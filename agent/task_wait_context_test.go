package agent

import (
	"context"
	"encoding/json"
	"errors"
	"sync/atomic"
	"testing"
	"time"
)

type waitReadStore struct {
	TaskStore
	calls          atomic.Int32
	firstAvailable bool
	blocked        chan struct{}
	release        chan struct{}
}

func (s *waitReadStore) GetTask(ctx context.Context, scope, id string) (TaskRecord, error) {
	if s.calls.Add(1) == 1 && s.firstAvailable {
		return TaskRecord{Scope: scope, ID: id, Info: TaskInfo{ID: id, Tool: "read", State: "running"}, LeaseUntil: time.Now().Add(time.Hour)}, nil
	}
	select {
	case s.blocked <- struct{}{}:
	default:
	}
	select {
	case <-ctx.Done():
		return TaskRecord{}, ctx.Err()
	case <-s.release:
		return TaskRecord{}, errors.New("read continued after wait")
	}
}

func TestTaskWaitBoundsStorageReads(t *testing.T) {
	for _, tc := range []struct {
		name    string
		first   bool
		timeout time.Duration
		cancel  bool
		want    error
	}{
		{"caller cancellation", false, 10 * time.Second, true, context.Canceled},
		{"no initial snapshot", false, 50 * time.Millisecond, false, context.DeadlineExceeded},
		{"cancel during refresh", true, 10 * time.Second, true, context.Canceled},
		{"last known snapshot", true, 50 * time.Millisecond, false, nil},
		{"zero waits once", true, 0, false, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &waitReadStore{TaskStore: NewMemoryTaskStore(), firstAvailable: tc.first, blocked: make(chan struct{}, 1), release: make(chan struct{})}
			defer close(store.release)
			r := taskRuntimeFixture(t, TaskConfig{Store: store, PollInterval: time.Millisecond})
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			type response struct {
				rows []TaskInfo
				err  error
			}
			result := make(chan response, 1)
			go func() {
				rows, err := r.Wait(ctx, "scope", []string{"task"}, map[string]bool{"read": true}, tc.timeout, true)
				result <- response{rows, err}
			}()
			if tc.cancel {
				select {
				case <-store.blocked:
					cancel()
				case <-time.After(time.Second):
					t.Fatal("read never reached the store")
				}
			}
			select {
			case got := <-result:
				if !errors.Is(got.err, tc.want) {
					t.Fatalf("got %v, want %v", got.err, tc.want)
				}
				if got.err == nil && (len(got.rows) != 1 || got.rows[0].State != "running") {
					t.Fatalf("lost prior snapshot: %+v", got.rows)
				}
				if tc.timeout == 0 && store.calls.Load() != 1 {
					t.Fatalf("immediate poll made %d reads", store.calls.Load())
				}
			case <-time.After(time.Second):
				t.Fatal("storage outlived the wait")
			}
		})
	}
}

func TestTaskWaitCancellationDoesNotCancelExecution(t *testing.T) {
	r := taskRuntimeFixture(t, TaskConfig{})
	started, release := make(chan struct{}), make(chan struct{})
	tool := Tool{Name: "read", Effect: ToolEffectRead, Handler: func(ctx context.Context, _ json.RawMessage) (string, error) {
		close(started)
		select {
		case <-ctx.Done():
			return "", ctx.Err()
		case <-release:
			return "original result", nil
		}
	}}
	row, err := r.Start(t.Context(), "scope", "turn", "original", tool, json.RawMessage("{}"))
	if err != nil {
		t.Fatal(err)
	}
	<-started
	allowed := map[string]bool{"read": true}
	rows, err := r.Wait(t.Context(), "scope", []string{row.ID}, allowed, 20*time.Millisecond, true)
	if err != nil || len(rows) != 1 || rows[0].State != "running" {
		t.Fatalf("expected live task: %+v %v", rows, err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := r.Wait(ctx, "scope", []string{row.ID}, allowed, time.Second, true); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	close(release)
	wait, stop := context.WithTimeout(t.Context(), 2*time.Second)
	defer stop()
	got, err := r.AwaitResult(wait, "scope", row.ID, allowed)
	if err != nil || got.State != "completed" || got.Result != "original result" {
		t.Fatalf("original task lost: %+v %v", got, err)
	}
}
