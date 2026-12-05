// Package einostoretest 验证 iHTML 会话存储遵守 Eino 的公开事件协议。
package einostoretest

import (
	"context"
	"errors"
	"reflect"
	"testing"

	"github.com/cloudwego/eino/adk"
	"github.com/cloudwego/eino/schema"
)

type extensionPayload struct {
	Text string
}

func init() {
	schema.RegisterName[*extensionPayload]("ihtml_eino_storetest_extension")
}

// Run 检查内存和 PostgreSQL 存储的同一套读写边界。Eino 已将原测试入口改为包内函数。
func Run(t *testing.T, store adk.SessionEventStore[*schema.Message]) {
	t.Helper()
	ctx := t.Context()
	first := message("first", "原始内容")
	idle := &adk.SessionEvent[*schema.Message]{
		EventID: "idle", Kind: adk.SessionEventSessionStatusIdle,
		Lifecycle: &adk.LifecycleEvent{
			State: adk.SessionRunStateIdle, StopReason: &adk.StopReason{Type: adk.StopReasonEndTurn},
		},
	}
	extension := &adk.SessionEvent[*schema.Message]{
		EventID: "extension", Kind: "x.ihtml.contract",
		Extension: &adk.SessionExtensionEvent{Data: &extensionPayload{Text: "扩展内容"}},
	}
	last := message("last", "结尾")
	last.TurnID = "turn"
	last.Extra = map[string]any{"source": "fixture"}
	if err := store.AppendEvents(ctx, "session", []*adk.SessionEvent[*schema.Message]{first, idle}); err != nil {
		t.Fatal(err)
	}
	if err := store.AppendEvents(ctx, "session", []*adk.SessionEvent[*schema.Message]{extension, last}); err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		name    string
		request *adk.LoadSessionEventsRequest
		want    []*adk.SessionEvent[*schema.Message]
		next    string
	}{
		{"complete", nil, []*adk.SessionEvent[*schema.Message]{first, idle, extension, last}, ""},
		{"forward page", &adk.LoadSessionEventsRequest{Limit: 2}, []*adk.SessionEvent[*schema.Message]{first, idle}, "idle"},
		{"forward cursor", &adk.LoadSessionEventsRequest{After: "idle", Limit: 2}, []*adk.SessionEvent[*schema.Message]{extension, last}, ""},
		{"reverse page", &adk.LoadSessionEventsRequest{Reverse: true, Limit: 2}, []*adk.SessionEvent[*schema.Message]{last, extension}, "extension"},
		{"reverse cursor", &adk.LoadSessionEventsRequest{Reverse: true, After: "extension", Limit: 2}, []*adk.SessionEvent[*schema.Message]{idle, first}, ""},
		{"forward end", &adk.LoadSessionEventsRequest{After: "last"}, nil, ""},
		{"reverse end", &adk.LoadSessionEventsRequest{Reverse: true, After: "first"}, nil, ""},
		{"extension filter", &adk.LoadSessionEventsRequest{Kinds: []adk.SessionEventKind{extension.Kind}}, []*adk.SessionEvent[*schema.Message]{extension}, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			checkPage(t, ctx, store, "session", tc.request, tc.next, tc.want...)
		})
	}
	for _, reverse := range []bool{false, true} {
		if _, err := store.LoadEvents(ctx, "session", &adk.LoadSessionEventsRequest{After: "unknown", Reverse: reverse}); !errors.Is(err, adk.ErrEventIDOutOfRange) {
			t.Fatalf("unknown cursor, reverse=%t: got %v", reverse, err)
		}
	}

	for _, tc := range []struct {
		name  string
		batch []*adk.SessionEvent[*schema.Message]
		want  error
	}{
		{"existing duplicate", []*adk.SessionEvent[*schema.Message]{message("uncommitted", "new"), message("first", "duplicate")}, adk.ErrDuplicateEventID},
		{"duplicate within batch", []*adk.SessionEvent[*schema.Message]{message("new", "new"), message("new", "duplicate")}, adk.ErrDuplicateEventID},
		{"empty event ID", []*adk.SessionEvent[*schema.Message]{message("", "invalid")}, adk.ErrInvalidEventID},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if err := store.AppendEvents(ctx, "session", tc.batch); !errors.Is(err, tc.want) {
				t.Fatalf("append error=%v, want %v", err, tc.want)
			}
			checkPage(t, ctx, store, "session", nil, "", first, idle, extension, last)
		})
	}
	checkPage(t, ctx, store, "other", nil, "")
	other := message("first", "独立会话")
	if err := store.AppendEvents(ctx, "other", []*adk.SessionEvent[*schema.Message]{other}); err != nil {
		t.Fatal(err)
	}
	checkPage(t, ctx, store, "other", nil, "", other)
	checkPage(t, ctx, store, "session", nil, "", first, idle, extension, last)
}

func message(id, content string) *adk.SessionEvent[*schema.Message] {
	return &adk.SessionEvent[*schema.Message]{EventID: id, Kind: adk.SessionEventMessage, Message: schema.UserMessage(content)}
}

func checkPage(t *testing.T, ctx context.Context, store adk.SessionEventStore[*schema.Message], session string, request *adk.LoadSessionEventsRequest, next string, want ...*adk.SessionEvent[*schema.Message]) {
	t.Helper()
	got, err := store.LoadEvents(ctx, session, request)
	if err != nil || got == nil {
		t.Fatalf("load %s: result=%v, err=%v", session, got, err)
	}
	if got.Next != next || len(got.Events) != len(want) {
		t.Fatalf("load %s: got %d events, next=%q, want %d events, next=%q", session, len(got.Events), got.Next, len(want), next)
	}
	for i, value := range want {
		if !reflect.DeepEqual(got.Events[i], value) {
			t.Errorf("event %d = %#v, want %#v", i, got.Events[i], value)
		}
	}
}
