package sqlstore

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/cloudwego/eino/adk"
	"github.com/cloudwego/eino/schema"
	_ "github.com/lib/pq"
	"github.com/zdypro888/ihtml/internal/einostoretest"
)

func testStore(t testing.TB, serializer schema.Serializer) *Store[*schema.Message] {
	t.Helper()
	dsn := os.Getenv("IHTML_TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("set IHTML_TEST_POSTGRES_DSN to run PostgreSQL contracts")
	}
	db, err := sql.Open("postgres", dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	s, err := New[*schema.Message](db, Config{Namespace: fmt.Sprintf("test-%d", time.Now().UnixNano()), EventSerializer: serializer})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Init(context.Background()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		db.Exec(`DELETE FROM ihtml_agent_sessions WHERE namespace=$1`, s.namespace)
		db.Exec(`DELETE FROM ihtml_agent_checkpoints WHERE namespace=$1`, s.namespace)
	})
	return s
}

func event(id, text string) *adk.SessionEvent[*schema.Message] {
	return &adk.SessionEvent[*schema.Message]{EventID: id, Message: schema.UserMessage(text)}
}

func TestPostgresConformance(t *testing.T) {
	einostoretest.Run(t, testStore(t, nil))
}

type countingSerializer struct {
	schema.Serializer
	writes int
	reads  int
}

func (s *countingSerializer) Marshal(value any) ([]byte, error) {
	s.writes++
	return s.Serializer.Marshal(value)
}

func (s *countingSerializer) Unmarshal(data []byte, value any) error {
	s.reads++
	return s.Serializer.Unmarshal(data, value)
}

func TestPostgresUsesConfiguredSerializer(t *testing.T) {
	serializer := &countingSerializer{Serializer: &schema.HumanReadableSerializer{}}
	einostoretest.Run(t, testStore(t, serializer))
	if serializer.writes == 0 || serializer.reads == 0 {
		t.Fatalf("configured serializer was bypassed: writes=%d reads=%d", serializer.writes, serializer.reads)
	}
}

func TestPostgresReadsSessionWrittenBeforeEinoUpgrade(t *testing.T) {
	s := testStore(t, nil)
	ctx := t.Context()
	// 该原始字节由 Eino v0.10.0-alpha.12 的 HumanReadableSerializer 生成。
	const beforeUpgrade = `{"$type":"*_eino_adk_session_event","event_id":"legacy-message","kind":"message","message":{"content":"stored before Eino upgrade","role":"user"},"timestamp":"0001-01-01T00:00:00Z"}`
	const sessionID = "older-session"
	if _, err := s.db.ExecContext(ctx, `INSERT INTO ihtml_agent_sessions (namespace, session_id, next_seq) VALUES ($1, $2, 1)`, s.namespace, sessionID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.ExecContext(ctx, `INSERT INTO ihtml_agent_events (namespace, session_id, seq, event_id, kind, payload) VALUES ($1, $2, 1, 'legacy-message', 'message', $3)`, s.namespace, sessionID, []byte(beforeUpgrade)); err != nil {
		t.Fatal(err)
	}
	if err := s.AppendEvents(ctx, sessionID, []*adk.SessionEvent[*schema.Message]{event("new-message", "stored after Eino upgrade")}); err != nil {
		t.Fatal(err)
	}
	page, err := s.LoadEvents(ctx, sessionID, &adk.LoadSessionEventsRequest{Limit: 1})
	if err != nil || len(page.Events) != 1 || page.Next != "legacy-message" || page.Events[0].Message.Content != "stored before Eino upgrade" {
		t.Fatalf("legacy page: %#v, %v", page, err)
	}
	continuation, err := s.LoadEvents(ctx, sessionID, &adk.LoadSessionEventsRequest{After: page.Next})
	if err != nil || len(continuation.Events) != 1 || continuation.Events[0].EventID != "new-message" {
		t.Fatalf("continue old session: %#v, %v", continuation, err)
	}
}

func TestPostgresIsolationAtomicityAndRestart(t *testing.T) {
	s := testStore(t, nil)
	ctx := context.Background()
	if err := s.AppendEvents(ctx, "session", []*adk.SessionEvent[*schema.Message]{event("first", "original")}); err != nil {
		t.Fatal(err)
	}
	// A late duplicate must roll back the entire batch, including its earlier insert.
	err := s.AppendEvents(ctx, "session", []*adk.SessionEvent[*schema.Message]{event("new", "uncommitted"), event("first", "duplicate")})
	if !errors.Is(err, adk.ErrDuplicateEventID) {
		t.Fatalf("duplicate: %v", err)
	}
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			if err := s.AppendEvents(ctx, "session", []*adk.SessionEvent[*schema.Message]{event(fmt.Sprint(i), "concurrent")}); err != nil {
				t.Error(err)
			}
		}(i)
	}
	wg.Wait()
	// Reopen the DB connection as a restarted process would; no in-memory state is shared.
	reopened, err := sql.Open("postgres", os.Getenv("IHTML_TEST_POSTGRES_DSN"))
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	restored, err := New[*schema.Message](reopened, Config{Namespace: s.namespace})
	if err != nil {
		t.Fatal(err)
	}
	loaded, err := restored.LoadEvents(ctx, "session", nil)
	if err != nil || len(loaded.Events) != 9 || loaded.Events[0].Message.Content != "original" {
		t.Fatalf("restart: %#v %v", loaded, err)
	}
	other, _ := New[*schema.Message](reopened, Config{Namespace: s.namespace + "-other"})
	isolated, err := other.LoadEvents(ctx, "session", nil)
	if err != nil || len(isolated.Events) != 0 {
		t.Fatalf("namespace leak: %v", err)
	}
	for _, id := range []string{"session/runner_checkpoint", fmt.Sprintf("ihtml:approval:%x", sha256.Sum256([]byte("session")))} {
		if err := s.Set(ctx, id, []byte{0, 1, 255}); err != nil {
			t.Fatal(err)
		}
		b, ok, err := restored.Get(ctx, id)
		if err != nil || !ok || string(b) != string([]byte{0, 1, 255}) {
			t.Fatalf("checkpoint: %v", err)
		}
		if _, ok, err := other.Get(ctx, id); err != nil || ok {
			t.Fatalf("checkpoint namespace leak: %v", err)
		}
	}
	if err := restored.DeleteSession(ctx, "session"); err != nil {
		t.Fatal(err)
	}
	loaded, err = s.LoadEvents(ctx, "session", nil)
	if err != nil || len(loaded.Events) != 0 {
		t.Fatalf("session not deleted: %v", err)
	}
	if _, ok, err := s.Get(ctx, "session/runner_checkpoint"); err != nil || ok {
		t.Fatalf("checkpoint not deleted: %v", err)
	}
	if err := s.Set(ctx, "empty", nil); err != nil {
		t.Fatal(err)
	}
	if b, ok, err := s.Get(ctx, "empty"); err != nil || !ok || len(b) != 0 {
		t.Fatalf("empty checkpoint: %v", err)
	}
}

// Ownership changes and event/checkpoint writes share the host row lock. A
// rejected guard must leave every storage mutation rolled back.
func TestPostgresWriteGuardFencesAllMutations(t *testing.T) {
	s := testStore(t, nil)
	ctx := context.Background()
	if err := s.AppendEvents(ctx, "session", []*adk.SessionEvent[*schema.Message]{event("first", "retained")}); err != nil {
		t.Fatal(err)
	}
	if err := s.Set(ctx, "session/runner_checkpoint", []byte("retained")); err != nil {
		t.Fatal(err)
	}
	denied := errors.New("owner changed")
	guarded, err := New[*schema.Message](s.db, Config{Namespace: s.namespace, BeforeWrite: func(ctx context.Context, tx *sql.Tx) error {
		// This write is deliberately before rejection: it too must roll back.
		_, err := tx.ExecContext(ctx, `DELETE FROM ihtml_agent_events WHERE namespace=$1`, s.namespace)
		if err != nil {
			return err
		}
		return denied
	}})
	if err != nil {
		t.Fatal(err)
	}
	for _, fn := range []func() error{
		func() error {
			return guarded.AppendEvents(ctx, "session", []*adk.SessionEvent[*schema.Message]{event("second", "denied")})
		},
		func() error { return guarded.Set(ctx, "session/runner_checkpoint", []byte("denied")) },
		func() error { return guarded.Delete(ctx, "session/runner_checkpoint") },
		func() error { return guarded.DeleteSession(ctx, "session") },
	} {
		if !errors.Is(fn(), denied) {
			t.Fatal("write did not propagate ownership rejection")
		}
	}
	loaded, err := guarded.LoadEvents(ctx, "session", nil)
	if err != nil || len(loaded.Events) != 1 || loaded.Events[0].Message.Content != "retained" {
		t.Fatalf("events changed: %v %v", loaded, err)
	}
	b, ok, err := guarded.Get(ctx, "session/runner_checkpoint")
	if err != nil || !ok || string(b) != "retained" {
		t.Fatal("checkpoint changed after rejected write")
	}
}
