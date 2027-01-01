package chat

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/cloudwego/eino/adk"
	"github.com/cloudwego/eino/schema"
	"github.com/zdypro888/ihtml/internal/einostoretest"
)

func historyEvent(id, content string) *adk.SessionEvent[*schema.Message] {
	return &adk.SessionEvent[*schema.Message]{
		EventID: id,
		Kind:    adk.SessionEventMessage,
		Message: schema.UserMessage(content),
	}
}

func TestBoundedHistoryEinoConformance(t *testing.T) {
	einostoretest.Run(t, newBoundedSessionStore(historyLimits{
		maxSessions: -1,
		maxEvents:   -1,
		maxBytes:    -1,
		idleTTL:     -1,
	}))
}

func TestBoundedHistoryPrunesOldestEvents(t *testing.T) {
	store := newBoundedSessionStore(historyLimits{maxSessions: 10, maxEvents: 2, maxBytes: 1 << 20, idleTTL: time.Hour})
	ctx := context.Background()
	if err := store.AppendEvents(ctx, "s", []*adk.SessionEvent[*schema.Message]{
		historyEvent("1", "one"), historyEvent("2", "two"), historyEvent("3", "three"),
	}); err != nil {
		t.Fatal(err)
	}
	loaded, err := store.LoadEvents(ctx, "s", nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(loaded.Events) != 2 || loaded.Events[0].EventID != "2" || loaded.Events[1].EventID != "3" {
		t.Fatalf("unexpected retained events: %+v", loaded.Events)
	}
	_, err = store.LoadEvents(ctx, "s", &adk.LoadSessionEventsRequest{After: "1"})
	if !errors.Is(err, adk.ErrEventIDOutOfRange) {
		t.Fatalf("pruned cursor should be out of range: %v", err)
	}
}

func TestBoundedHistoryPrunesBySerializedBytes(t *testing.T) {
	const limit = int64(1800)
	store := newBoundedSessionStore(historyLimits{maxSessions: 10, maxEvents: 100, maxBytes: limit, idleTTL: time.Hour})
	events := make([]*adk.SessionEvent[*schema.Message], 0, 8)
	for i := 0; i < 8; i++ {
		events = append(events, historyEvent(string(rune('a'+i)), strings.Repeat("x", 300)))
	}
	if err := store.AppendEvents(context.Background(), "s", events); err != nil {
		t.Fatal(err)
	}
	entry := store.sessions["s"]
	if entry == nil || entry.bytes > limit || len(entry.events) >= len(events) || len(entry.events) == 0 {
		t.Fatalf("byte retention failed: bytes=%d events=%d", entry.bytes, len(entry.events))
	}
}

func TestBoundedHistoryLRUEvictsInactiveSessions(t *testing.T) {
	store := newBoundedSessionStore(historyLimits{maxSessions: 2, maxEvents: 10, maxBytes: 1 << 20, idleTTL: time.Hour})
	for _, id := range []string{"s1", "s2", "s3"} {
		store.acquire(id)
		if err := store.AppendEvents(context.Background(), id, []*adk.SessionEvent[*schema.Message]{historyEvent(id, id)}); err != nil {
			t.Fatal(err)
		}
		store.release(id)
	}
	if len(store.sessions) != 2 || store.sessions["s1"] != nil || store.sessions["s2"] == nil || store.sessions["s3"] == nil {
		t.Fatalf("unexpected LRU sessions: %#v", store.sessions)
	}
}

func TestBoundedHistoryPinsActiveSession(t *testing.T) {
	store := newBoundedSessionStore(historyLimits{maxSessions: 1, maxEvents: 10, maxBytes: 1 << 20, idleTTL: time.Hour})
	store.acquire("active")
	store.acquire("new")
	if len(store.sessions) != 2 {
		t.Fatalf("active sessions should be temporarily retained: %d", len(store.sessions))
	}
	store.release("new")
	if len(store.sessions) != 1 || store.sessions["active"] == nil {
		t.Fatalf("inactive session should be evicted before active: %#v", store.sessions)
	}
	store.release("active")
}

func TestBoundedHistoryExpiresIdleSessions(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	store := newBoundedSessionStore(historyLimits{maxSessions: 10, maxEvents: 10, maxBytes: 1 << 20, idleTTL: time.Minute})
	store.now = func() time.Time { return now }
	store.acquire("old")
	store.release("old")
	now = now.Add(time.Minute)
	store.acquire("new")
	if store.sessions["old"] != nil {
		t.Fatal("idle session was not expired")
	}
	store.release("new")
}

func TestSecureSessionIDIsStableAndUnambiguous(t *testing.T) {
	a := secureSessionID("a-b", "c")
	b := secureSessionID("a", "b-c")
	if a == b {
		t.Fatal("ambiguous user/csid pairs collided")
	}
	if a != secureSessionID("a-b", "c") {
		t.Fatal("stable csid did not produce stable session ID")
	}
	if strings.Contains(a, "a-b") {
		t.Fatalf("session ID leaks source identifiers: %q", a)
	}
}

func TestHistoryMissAndRejectedAppendDoNotEvict(t *testing.T) {
	store := newBoundedSessionStore(historyLimits{maxSessions: 1, maxBytes: 2048})
	ctx := t.Context()
	if err := store.AppendEvents(ctx, "kept", []*adk.SessionEvent[*schema.Message]{historyEvent("one", "hello")}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.LoadEvents(ctx, "missing", nil); err != nil {
		t.Fatal(err)
	}
	if err := store.AppendEvents(ctx, "oversized", []*adk.SessionEvent[*schema.Message]{historyEvent("two", strings.Repeat("a", 5000))}); !errors.Is(err, errHistoryEventTooLarge) {
		t.Fatal(err)
	}
	if err := store.AppendEvents(ctx, "empty", nil); err != nil {
		t.Fatal(err)
	}
	got, err := store.LoadEvents(ctx, "kept", nil)
	if err != nil || len(got.Events) != 1 || len(store.sessions) != 1 {
		t.Fatalf("read miss or rejected append displaced saved session: %v %v", got, err)
	}
}

func TestHistoryRollingCursors(t *testing.T) {
	store := newBoundedSessionStore(historyLimits{maxSessions: 1, maxEvents: 4})
	ctx := t.Context()
	for i := 0; i < 50; i++ {
		id := strconv.Itoa(i)
		if err := store.AppendEvents(ctx, "s", []*adk.SessionEvent[*schema.Message]{historyEvent(id, id)}); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct {
		reverse           bool
		after, want, next string
	}{
		{false, "46", "47", "47"}, {true, "49", "48", "48"}, {true, "47", "46", ""}, {false, "48", "49", ""},
	} {
		got, err := store.LoadEvents(ctx, "s", &adk.LoadSessionEventsRequest{After: tc.after, Limit: 1, Reverse: tc.reverse})
		if err != nil || len(got.Events) != 1 || got.Events[0].EventID != tc.want || got.Next != tc.next {
			t.Fatalf("cursor %+v: %+v %v", tc, got, err)
		}
	}
	if _, err := store.LoadEvents(ctx, "s", &adk.LoadSessionEventsRequest{After: "45"}); !errors.Is(err, adk.ErrEventIDOutOfRange) {
		t.Fatal(err)
	}
	if err := store.AppendEvents(ctx, "s", []*adk.SessionEvent[*schema.Message]{historyEvent("50", "50"), historyEvent("46", "duplicate")}); !errors.Is(err, adk.ErrDuplicateEventID) {
		t.Fatal(err)
	}
	if err := store.AppendEvents(ctx, "s", []*adk.SessionEvent[*schema.Message]{historyEvent("45", "reused")}); err != nil {
		t.Fatal(err)
	}
}

func BenchmarkHistoryRollingAppend(b *testing.B) {
	s := newBoundedSessionStore(historyLimitsFromConfig(Config{}))
	for i := range defaultHistoryEvents {
		if err := s.AppendEvents(b.Context(), "s", []*adk.SessionEvent[*schema.Message]{historyEvent(strconv.Itoa(i), "old")}); err != nil {
			b.Fatal(err)
		}
	}
	i := defaultHistoryEvents
	b.ReportAllocs()
	for b.Loop() {
		if err := s.AppendEvents(b.Context(), "s", []*adk.SessionEvent[*schema.Message]{historyEvent(strconv.Itoa(i), "next")}); err != nil {
			b.Fatal(err)
		}
		i++
	}
}

type pausedHistoryDecode struct {
	schema.Serializer
	started chan struct{}
	resume  chan struct{}
}

func (p *pausedHistoryDecode) Unmarshal(data []byte, target any) error {
	close(p.started)
	<-p.resume
	return p.Serializer.Unmarshal(data, target)
}

func TestHistoryEvictionDuringRead(t *testing.T) {
	store := newBoundedSessionStore(historyLimits{maxEvents: 1})
	decoder := &pausedHistoryDecode{Serializer: store.serializer, started: make(chan struct{}), resume: make(chan struct{})}
	store.serializer = decoder
	ctx := t.Context()
	first := historyEvent("first", "first")
	first.Kind = ""
	if err := store.AppendEvents(ctx, "s", []*adk.SessionEvent[*schema.Message]{first}); err != nil {
		t.Fatal(err)
	}
	if first.Kind != "" {
		t.Fatal("append changed the caller's event")
	}
	done := make(chan error, 1)
	go func() {
		page, err := store.LoadEvents(ctx, "s", nil)
		if err == nil && (len(page.Events) != 1 || page.Events[0].EventID != "first") {
			err = errors.New("page changed during decode")
		}
		done <- err
	}()
	select {
	case <-decoder.started:
	case <-time.After(3 * time.Second):
		close(decoder.resume)
		t.Fatal("decode did not start")
	}
	appended := make(chan error, 1)
	go func() {
		appended <- store.AppendEvents(ctx, "s", []*adk.SessionEvent[*schema.Message]{historyEvent("second", "second")})
	}()
	select {
	case err := <-appended:
		if err != nil {
			t.Error(err)
		}
	case <-time.After(3 * time.Second):
		t.Error("slow decoder blocked the writer")
	}
	close(decoder.resume)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}
