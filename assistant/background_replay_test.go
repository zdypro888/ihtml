package assistant

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/zdypro888/ihtml"
)

func replayContents(t *testing.T, r *backgroundReplay) []ihtml.ChatStreamEvent {
	t.Helper()
	events, err := r.events()
	if err != nil {
		t.Fatal(err)
	}
	var size int
	for _, event := range events {
		raw, err := json.Marshal(event)
		if err != nil {
			t.Fatal(err)
		}
		size += len(raw)
	}
	if r.bytes != size || size > r.limit {
		t.Fatalf("replay budget: charged %d, encoded %d, limit %d", r.bytes, size, r.limit)
	}
	return events
}

func TestReplayCoalescesOnlyConsecutivePrefixes(t *testing.T) {
	var seq uint64
	r := backgroundReplay{limit: 1 << 20}
	write := func(id, kind, text string) {
		t.Helper()
		seq++
		event := ihtml.ChatStreamEvent{Type: kind, RunID: id, BackgroundSeq: seq, Delta: text}
		if err := r.record(event, nil); err != nil {
			t.Fatal(err)
		}
		replayContents(t, &r)
	}
	write("a", ihtml.ChatStreamAssistantDelta, "你好🦊")
	write("a", ihtml.ChatStreamAssistantDelta, "\u2028<>&\"\n")
	saved := replayContents(t, &r)
	write("b", ihtml.ChatStreamAssistantDelta, "B")
	write("a", ihtml.ChatStreamAssistantDelta, "追加")
	write("b", ihtml.ChatStreamAssistantSnapshot, "替换")
	write("b", ihtml.ChatStreamAssistantDelta, "/B")
	write("a", ihtml.ChatStreamAssistantReset, "")
	write("a", ihtml.ChatStreamAssistantDelta, "重新\xff开始")
	write("a", ihtml.ChatStreamAssistantDone, "")
	write("b", ihtml.ChatStreamTurnError, "")
	if len(r.drafts) != 0 {
		t.Fatal("terminal events must release all buffers")
	}
	var got []string
	for _, ev := range replayContents(t, &r) {
		if ev.Type == ihtml.ChatStreamAssistantSnapshot {
			got = append(got, ev.Delta)
		}
	}
	want := []string{"你好🦊\u2028<>&\"\n", "B", "你好🦊\u2028<>&\"\n追加", "替换/B", "重新�开始"}
	if !slices.Equal(got, want) || len(saved) != 1 || saved[0].Delta != want[0] {
		t.Fatalf("snapshots %q (old prefix %q)", got, saved[0].Delta)
	}
}

func TestReplayEvictionCannotPromoteASuffix(t *testing.T) {
	r := backgroundReplay{limit: 512}
	active := map[string]bool{"run": true}
	var seq uint64
	record := func(kind, delta, message string) {
		t.Helper()
		seq++
		if err := r.record(ihtml.ChatStreamEvent{Type: kind, RunID: "run", BackgroundSeq: seq, Delta: delta, Message: message}, active); err != nil {
			t.Fatal(err)
		}
		replayContents(t, &r)
	}
	record(ihtml.ChatStreamAssistantDelta, "开头", "")
	for range 50 {
		record("background_user_message", "", strings.Repeat("文", 95))
	}
	if len(r.frames) != 1 || r.drafts["run"] != nil {
		t.Fatal("unanswered messages retained an evicted prefix")
	}
	record(ihtml.ChatStreamAssistantDelta, "孤立的后半段", "")
	if len(r.frames) != 1 {
		t.Fatal("replayed an incomplete answer")
	}
	record(ihtml.ChatStreamAssistantSnapshot, "完整替换", "")
	record(ihtml.ChatStreamAssistantDelta, "+新回复", "")
	if got := replayContents(t, &r); got[len(got)-1].Delta != "完整替换+新回复" {
		t.Fatal("authoritative replacement did not restart stream")
	}
	record(ihtml.ChatStreamAssistantDelta, strings.Repeat("<", 90), "")
	record(ihtml.ChatStreamAssistantDelta, "孤立的后半段", "")
	if r.drafts["run"] != nil {
		t.Fatal("oversized escaped prefix was retained")
	}
	record(ihtml.ChatStreamAssistantReset, "", "")
	record(ihtml.ChatStreamAssistantDelta, "新回复", "")
	if got := replayContents(t, &r); got[len(got)-1].Delta != "新回复" {
		t.Fatal("reset did not restart stream")
	}
}

func TestBackgroundReplayDetachesCardsAndKeepsCompletionBoundary(t *testing.T) {
	hub, _ := backgroundFixture(t, &fakeEngine{})
	first := attachBackground(t, hub, t.Context(), "owner", "one", newRecorder())
	publish := first.(*backgroundAttachment).session.publish
	call := &ihtml.ProposedToolCall{ID: "id", Title: "original"}
	for _, ev := range []ihtml.ChatStreamEvent{
		{Type: ihtml.ChatStreamTaskScopeStatus},
		{Type: ihtml.ChatStreamTurnStart, RunID: "a"},
		{Type: ihtml.ChatStreamToolStart, RunID: "a", ToolCall: call},
		{Type: ihtml.ChatStreamAssistantDone, RunID: "a"},
	} {
		if err := publish(ev); err != nil {
			t.Fatal(err)
		}
	}
	call.Title = "mutated by sender"
	first.Close()
	for range 2 {
		log := newRecorder()
		session := attachBackground(t, hub, t.Context(), "owner", "one", log)
		events := log.snapshot()
		if len(events) < 3 || len(events[0].ReplayCompletions) != 1 || events[0].ReplayCompletions[0].RunID != "a" || events[1].ToolCall == nil || events[1].ToolCall.Title != "original" {
			t.Fatalf("incomplete or mutated replay: %+v", events)
		}
		events[1].ToolCall.Title = "mutated by receiver"
		session.Close()
	}
}

type brokenReplayMarshaler struct{}

func (brokenReplayMarshaler) MarshalJSON() ([]byte, error) {
	panic("a host extension panicked")
}

func TestReplayPreservesFormatAndExactToolNumbersAcrossPausedTurns(t *testing.T) {
	hub, _ := backgroundFixture(t, &fakeEngine{})
	first := attachBackground(t, hub, t.Context(), "owner", "one", newRecorder())
	session := first.(*backgroundAttachment).session
	publish := func(kind, delta, format string) {
		t.Helper()
		if err := session.publish(ihtml.ChatStreamEvent{Type: kind, RunID: "r", FlowID: "f", Delta: delta, ContentFormat: format}); err != nil {
			t.Fatal(err)
		}
	}
	publish(ihtml.ChatStreamTurnStart, "", "")
	publish(ihtml.ChatStreamAssistantDelta, "<em>", "text")
	publish(ihtml.ChatStreamAssistantDelta, "hello", "")
	publish(ihtml.ChatStreamAssistantDelta, "</em>", "html")
	publish(ihtml.ChatStreamAssistantReset, "", "")
	publish(ihtml.ChatStreamAssistantDelta, "**hi**", "markdown")
	if err := session.publish(ihtml.ChatStreamEvent{Type: ihtml.ChatStreamToolStart, ToolCall: &ihtml.ProposedToolCall{Body: brokenReplayMarshaler{}}}); err == nil {
		t.Fatal("a broken host marshaler was accepted")
	}
	const largeID = "9007199254740993"
	if err := session.publish(ihtml.ChatStreamEvent{Type: ihtml.ChatStreamToolStart, RunID: "r", ToolCall: &ihtml.ProposedToolCall{Body: json.Number(largeID)}}); err != nil {
		t.Fatal(err)
	}
	publish(ihtml.ChatStreamTurnPaused, "", "")
	first.Close()
	session.mu.Lock()
	active, drafts := len(session.active), len(session.replay.drafts)
	session.mu.Unlock()
	if active != 0 || drafts != 0 {
		t.Fatalf("paused run retained execution state: %d, %d", active, drafts)
	}
	log := newRecorder()
	attachBackground(t, hub, t.Context(), "owner", "one", log)
	events := log.snapshot()
	if len(events) != 6 || events[1].ContentFormat != "text" || events[1].Delta != "<em>hello</em>" || events[3].ContentFormat != "markdown" ||
		events[4].ToolCall == nil || events[4].ToolCall.Body != json.Number(largeID) || events[5].BackgroundSeq != 8 || len(events[0].ReplayCompletions) != 0 {
		t.Fatalf("replay changed the format, body, sequence or pause status: %+v", events)
	}
}

func TestReplayMissingStartsStayWithTheirOwnRun(t *testing.T) {
	var order []string
	var completions []ihtml.ChatReplayCompletion
	events := []ihtml.ChatStreamEvent{
		{Type: "background_user_message", BackgroundSeq: 2},
		{Type: ihtml.ChatStreamAssistantDone, RunID: "first", FlowID: "a", BackgroundSeq: 3},
		{Type: ihtml.ChatStreamAssistantSnapshot, RunID: "second", FlowID: "b", BackgroundSeq: 5},
	}
	err := deliverReplay(events, func(ev ihtml.ChatStreamEvent) error {
		if !ev.BackgroundReplay {
			t.Fatal("unexpected live event")
		}
		if len(order) == 0 {
			completions = ev.ReplayCompletions
		} else if len(ev.ReplayCompletions) > 0 {
			t.Fatal("repeated completion list")
		}
		order = append(order, ev.Type+"/"+ev.FlowID)
		return nil
	})
	if err != nil || !slices.Equal(order, []string{"background_user_message/", "turn_start/a", "assistant_done/a", "turn_start/b", "assistant_snapshot/b"}) ||
		!slices.Equal(completions, []ihtml.ChatReplayCompletion{{RunID: "first", FlowID: "a", Sequence: 3}}) {
		t.Fatalf("event order=%v, completions=%v, err=%v", order, completions, err)
	}
}

func TestReplayCompletionMetadataFitsOneFrame(t *testing.T) {
	first := ihtml.ChatStreamEvent{Type: ihtml.ChatStreamTurnStart, RunID: "run", BackgroundReplay: true}
	items := make([]ihtml.ChatReplayCompletion, 2000)
	id := strings.Repeat("a&", 100)
	for i := range items {
		items[i] = ihtml.ChatReplayCompletion{RunID: id, Sequence: uint64(i + 1)}
	}
	first.ReplayCompletions = fittingCompletions(first, items)
	body, err := json.Marshal(first)
	count := len(first.ReplayCompletions)
	if err != nil || len(body) > ihtml.MaxChatOutboundFrameBytes || count == 0 || count == len(items) || first.ReplayCompletions[count-1].Sequence != 2000 {
		t.Fatalf("frame bytes=%d markers=%d err=%v", len(body), count, err)
	}
}

func TestBackgroundFailedReplayReleasesSubscriber(t *testing.T) {
	hub, _ := backgroundFixture(t, &fakeEngine{})
	original := attachBackground(t, hub, t.Context(), "owner", "one", newRecorder())
	e := original.(*backgroundAttachment).session
	if err := e.publish(ihtml.ChatStreamEvent{Type: ihtml.ChatStreamTurnStart, RunID: "r"}); err != nil {
		t.Fatal(err)
	}
	for _, emit := range []func(ihtml.ChatStreamEvent) error{
		func(ihtml.ChatStreamEvent) error { return errors.New("transport lost") },
		func(ihtml.ChatStreamEvent) error { panic("transport interrupted") },
	} {
		user, err := hub.NewSession(t.Context(), &ihtml.ChatSessionContext{User: "owner", Request: httptest.NewRequest("GET", "/?conversation=one", nil), Emit: emit})
		if err == nil || user != nil {
			t.Fatal("expected failure attaching broken transport")
		}
	}
	e.mu.Lock()
	clients := len(e.clients)
	e.mu.Unlock()
	hub.mu.Lock()
	pending := e.attaching
	hub.mu.Unlock()
	if clients != 1 || pending != 0 {
		t.Fatalf("leaked %d clients and %d pending", clients, pending)
	}
	if err := e.publish(ihtml.ChatStreamEvent{Type: ihtml.ChatStreamAssistantDone, RunID: "r", Message: "done"}); err != nil {
		t.Fatal(err)
	}
	log := newRecorder()
	attachBackground(t, hub, t.Context(), "owner", "one", log)
	if got := log.snapshot(); len(got) != 2 || got[1].Message != "done" {
		t.Fatal("next subscriber lost the result")
	}
}

func TestBackgroundConcurrentReattachIsAnOrderedStream(t *testing.T) {
	hub, _ := backgroundFixture(t, &fakeEngine{})
	first := attachBackground(t, hub, t.Context(), "owner", "one", newRecorder())
	e := first.(*backgroundAttachment).session
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	const count = 256
	const clients = 8
	publish := func(kind, delta string) error {
		return e.publish(ihtml.ChatStreamEvent{Type: kind, RunID: "run", Delta: delta})
	}
	if err := publish(ihtml.ChatStreamTurnStart, ""); err != nil {
		t.Fatal(err)
	}
	if err := publish(ihtml.ChatStreamAssistantDelta, "a"); err != nil {
		t.Fatal(err)
	}
	var wait sync.WaitGroup
	ready := make(chan struct{})
	gate := make(chan struct{})
	var once sync.Once
	logs := make([]*recorder, clients)
	for i := range logs {
		logs[i] = newRecorder()
		wait.Go(func() {
			client, err := hub.NewSession(ctx, &ihtml.ChatSessionContext{User: "owner", Request: httptest.NewRequest("GET", "/?conversation=one", nil), Emit: func(ev ihtml.ChatStreamEvent) error {
				once.Do(func() {
					close(ready)
					select {
					case <-gate:
					case <-ctx.Done():
					}
				})
				return logs[i].emit(ev)
			}})
			if err != nil {
				t.Error(err)
				return
			}
			t.Cleanup(client.Close)
		})
	}
	select {
	case <-ready:
	case <-ctx.Done():
		t.Fatal("no subscriber")
	}
	close(gate)
	for range count - 1 {
		if err := publish(ihtml.ChatStreamAssistantDelta, "a"); err != nil {
			t.Fatal(err)
		}
	}
	if err := publish(ihtml.ChatStreamAssistantDone, ""); err != nil {
		t.Fatal(err)
	}
	wait.Wait()
	for _, log := range logs {
		seq := uint64(0)
		var body strings.Builder
		live := false
		for _, ev := range log.snapshot() {
			if ev.BackgroundSeq <= seq || live && ev.BackgroundReplay {
				t.Fatal("replay duplicated or overtook a live event")
			}
			live = !ev.BackgroundReplay
			seq = ev.BackgroundSeq
			switch ev.Type {
			case ihtml.ChatStreamAssistantSnapshot:
				body.Reset()
				body.WriteString(ev.Delta)
			case ihtml.ChatStreamAssistantDelta:
				body.WriteString(ev.Delta)
			}
		}
		if seq != count+2 || body.String() != strings.Repeat("a", count) {
			t.Fatalf("seq=%d, bytes=%d", seq, body.Len())
		}
	}
}

func TestReplayDoesNotTurnNotificationsIntoTurnsOrReinspectAViewer(t *testing.T) {
	r := backgroundReplay{limit: 1 << 20}
	active := map[string]bool{"run": true}
	for i, ev := range []ihtml.ChatStreamEvent{
		{Type: ihtml.ChatStreamInspectRequest, RunID: "old", InspectID: "inspect"},
		{Type: ihtml.ChatStreamTaskComplete, RunID: "job"},
		{Type: ihtml.ChatStreamTaskProgress, RunID: "job"},
		{Type: ihtml.ChatStreamAssistantReset, RunID: "run", ContentFormat: "markdown"},
		{Type: ihtml.ChatStreamAssistantDelta, RunID: "run", Delta: "**hi**"},
	} {
		ev.BackgroundSeq = uint64(i + 1)
		if err := r.record(ev, active); err != nil {
			t.Fatal(err)
		}
	}
	var got []ihtml.ChatStreamEvent
	err := deliverReplay(replayContents(t, &r), func(ev ihtml.ChatStreamEvent) error {
		got = append(got, ev)
		return nil
	})
	if err != nil || len(got) != 5 || got[0].Type != ihtml.ChatStreamTaskComplete || got[1].Type != ihtml.ChatStreamTaskProgress || got[2].Type != ihtml.ChatStreamTurnStart || got[4].ContentFormat != "markdown" {
		t.Fatalf("unexpected notification replay: %v, %+v", err, got)
	}
}
