package assistant

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/zdypro888/ihtml"
)

type sessionFactory func(context.Context, *ihtml.ChatSessionContext) (ihtml.ChatSession, error)

func (f sessionFactory) NewSession(ctx context.Context, sc *ihtml.ChatSessionContext) (ihtml.ChatSession, error) {
	return f(ctx, sc)
}

type snapshotSession struct{ reads atomic.Int32 }

func (*snapshotSession) HandleEvent(context.Context, *ihtml.ChatClientEvent) {}
func (*snapshotSession) Close()                                              {}
func (s *snapshotSession) SnapshotEvents(context.Context) ([]ihtml.ChatStreamEvent, error) {
	s.reads.Add(1)
	return []ihtml.ChatStreamEvent{{Type: ihtml.ChatStreamTaskScopeStatus}}, nil
}

func backgroundByUser(_ context.Context, sc *ihtml.ChatSessionContext) (string, error) {
	return sc.User, nil
}

func attachAndClose(ctx context.Context, hub *BackgroundBackend, user string) error {
	c, err := hub.NewSession(ctx, &ihtml.ChatSessionContext{User: user, Emit: newRecorder().emit})
	if err == nil {
		c.Close()
	}
	return err
}

func TestBackgroundOpeningIsPerKeyAndCountsAgainstCapacity(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		wait := make(chan struct{})
		var opens, retains, releases atomic.Int32
		hub, err := NewBackgroundBackend(BackgroundConfig{
			Lifetime: t.Context(), Key: backgroundByUser, MaxSessions: 2,
			Retain: func(context.Context, *ihtml.ChatSessionContext) (func(), error) {
				retains.Add(1)
				return func() { releases.Add(1) }, nil
			},
			Backend: sessionFactory(func(_ context.Context, sc *ihtml.ChatSessionContext) (ihtml.ChatSession, error) {
				opens.Add(1)
				if sc.User == "slow" {
					<-wait
				}
				return new(snapshotSession), nil
			}),
		})
		if err != nil {
			t.Fatal(err)
		}
		defer hub.Close()
		release := sync.OnceFunc(func() { close(wait) })
		defer release()
		results := make(chan error, 10)
		for range 10 {
			go func() { results <- attachAndClose(t.Context(), hub, "slow") }()
		}
		synctest.Wait()
		if opens.Load() != 1 {
			t.Fatal("duplicated an in-flight backend")
		}
		fast := make(chan error, 1)
		go func() { fast <- attachAndClose(t.Context(), hub, "other") }()
		synctest.Wait()
		select {
		case err := <-fast:
			if err != nil {
				t.Fatal(err)
			}
		default:
			t.Fatal("an unrelated conversation was blocked")
		}
		if err := attachAndClose(t.Context(), hub, "full"); err == nil || retains.Load() != 2 {
			t.Fatal("opening slots must count before retaining resources")
		}
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		if !errors.Is(attachAndClose(ctx, hub, "slow"), context.DeadlineExceeded) {
			t.Fatal("cannot stop waiting for a shared session")
		}
		release()
		for range 10 {
			if err := <-results; err != nil {
				t.Fatal(err)
			}
		}
		hub.Close()
		if opens.Load() != 2 || releases.Load() != 2 {
			t.Fatal("wrong lifetime or duplicate backend")
		}
	})
}

func TestBackgroundConstructorFailureCanRetry(t *testing.T) {
	var retains, releases atomic.Int32
	hub, err := NewBackgroundBackend(BackgroundConfig{
		Lifetime: t.Context(), Key: backgroundByUser, MaxSessions: 1,
		Retain: func(context.Context, *ihtml.ChatSessionContext) (func(), error) {
			retains.Add(1)
			return func() { releases.Add(1) }, nil
		},
		Backend: sessionFactory(func(context.Context, *ihtml.ChatSessionContext) (ihtml.ChatSession, error) {
			switch retains.Load() {
			case 1:
				panic("host constructor failed")
			case 2:
				return nil, errors.New("not ready")
			case 3:
				return (*snapshotSession)(nil), nil
			}
			return new(snapshotSession), nil
		}),
	})
	if err != nil {
		t.Fatal(err)
	}
	defer hub.Close()
	for i := range 3 {
		if err := attachAndClose(t.Context(), hub, "u"); err == nil || int(releases.Load()) != i+1 {
			t.Fatal("failure leaked a reservation", i)
		}
	}
	if err := attachAndClose(t.Context(), hub, "u"); err != nil {
		t.Fatal(err)
	}
	hub.Close()
	if releases.Load() != 4 {
		t.Fatal("wrong release count")
	}
}

func TestBackgroundShutdownIncludesOpeningSessions(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		gate := make(chan struct{})
		var released atomic.Bool
		hub, err := NewBackgroundBackend(BackgroundConfig{
			Lifetime: t.Context(), Key: backgroundByUser,
			Retain: func(context.Context, *ihtml.ChatSessionContext) (func(), error) {
				return func() { released.Store(true) }, nil
			},
			Backend: sessionFactory(func(ctx context.Context, _ *ihtml.ChatSessionContext) (ihtml.ChatSession, error) {
				<-ctx.Done()
				<-gate
				return new(snapshotSession), nil
			}),
		})
		if err != nil {
			t.Fatal(err)
		}
		result := make(chan error, 1)
		go func() { result <- attachAndClose(t.Context(), hub, "u") }()
		synctest.Wait()
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		err = hub.Shutdown(ctx)
		close(gate)
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Fatal("did not wait for host unwinding", err)
		}
		hub.Close()
		if !errors.Is(<-result, ErrSessionRunnerClosed) || !released.Load() {
			t.Fatal("published a late session or lost its release")
		}
	})
}

func TestBackgroundUnattendedRestoreDoesNotReadViewerState(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var polls, opens atomic.Int32
		session := new(snapshotSession)
		hub, err := NewBackgroundBackend(BackgroundConfig{
			Lifetime: t.Context(), Key: backgroundByUser, RestoreInterval: time.Second,
			RestoreSessions: func(context.Context) ([]ihtml.ChatSessionContext, error) {
				polls.Add(1)
				return []ihtml.ChatSessionContext{{User: "u"}}, nil
			},
			Backend: sessionFactory(func(context.Context, *ihtml.ChatSessionContext) (ihtml.ChatSession, error) {
				opens.Add(1)
				return session, nil
			}),
		})
		if err != nil {
			t.Fatal(err)
		}
		defer hub.Close()
		time.Sleep(3500 * time.Millisecond)
		synctest.Wait()
		if opens.Load() != 1 || polls.Load() != 4 || session.reads.Load() != 0 {
			t.Fatal("unattended restore performed viewer work", opens.Load(), polls.Load(), session.reads.Load())
		}
		if err := attachAndClose(t.Context(), hub, "u"); err != nil || session.reads.Load() != 1 || opens.Load() != 1 {
			t.Fatal("real viewer did not receive exactly one fresh snapshot", err)
		}
	})
}

// Reserving a viewer must not hold the entire registry hostage to replay
// decoding, an in-flight tool marshaler or a session waiting to be swept.
func TestBackgroundReserveWhileSessionBusy(t *testing.T) {
	hub, err := NewBackgroundBackend(BackgroundConfig{
		Lifetime: t.Context(), Key: backgroundByUser,
		Backend: sessionFactory(func(context.Context, *ihtml.ChatSessionContext) (ihtml.ChatSession, error) {
			return new(snapshotSession), nil
		}),
	})
	if err != nil {
		t.Fatal(err)
	}
	defer hub.Close()
	sc := &ihtml.ChatSessionContext{User: "slow"}
	e, err := hub.acquire(t.Context(), sc)
	if err != nil {
		t.Fatal(err)
	}
	e.unpin()
	e.mu.Lock()
	unlock := sync.OnceFunc(e.mu.Unlock)
	defer unlock()
	later := time.Now().Add(hub.cfg.IdleTTL + time.Minute)
	reserved := make(chan *backgroundSession, 1)
	go func() {
		if len(hub.retireIdle(later)) > 0 {
			reserved <- nil
			return
		}
		again, _ := hub.acquire(t.Context(), sc)
		reserved <- again
	}()
	select {
	case again := <-reserved:
		if again != e {
			t.Fatal("busy session was replaced")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("reserving a viewer blocked on session state")
	}
	unlock()
	if len(hub.retireIdle(later)) != 0 {
		t.Fatal("swept a pinned session before attachment")
	}
	e.unpin()
	if len(hub.retireIdle(time.Now())) != 0 {
		t.Fatal("swept a recently released session")
	}
	retired := hub.retireIdle(later)
	if len(retired) != 1 || retired[0] != e {
		t.Fatal("idle session was not reclaimed")
	}
	e.close()
}
