//go:build unix

package einoengine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/zdypro888/ihtml/agent"
	"github.com/zdypro888/ihtml/agent/codex"
)

func TestPinnedCodexBoundaries(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "absent")
	c := Config{Provider: ProviderCodex, Model: "codex", CodexBinary: missing}
	for _, bad := range []Config{
		{Provider: ProviderOpenAI, APIKey: "test", Model: "m", CodexBinary: missing},
		{Provider: ProviderCodex, Model: "codex", CodexBinary: "relative"},
		{Provider: ProviderCodex, Model: "codex", APIKey: "test"},
	} {
		if _, err := New(t.Context(), bad); err == nil {
			t.Fatal("invalid provider boundary")
		}
	}
	if _, err := New(t.Context(), Config{Provider: ProviderOpenAI, OpenAIAPI: "responses", Model: "m", APIKey: "test"}, WithNativeCodexTools()); err == nil {
		t.Fatal("native tools applied to API")
	}
	if raw, _ := json.Marshal(c); strings.Contains(string(raw), missing) {
		t.Fatal("operator path serialized")
	}
	e, err := New(t.Context(), c, WithNativeCodexTools())
	if err != nil {
		t.Fatal(err)
	}
	if _, err = e.RunTurn(t.Context(), &agent.TurnRequest{DisableSession: true, UserText: "item"}); !errors.Is(err, codex.ErrNotInstalled) {
		t.Fatalf("pinned executable: %v", err)
	}
	if _, err = GenerateStructured(t.Context(), c, extractRequest()); !errors.Is(err, codex.ErrNotInstalled) {
		t.Fatalf("pinned extraction: %v", err)
	}
	for _, r := range []*agent.TurnRequest{
		{}, {DisableSession: true, RequireApproval: true}, {DisableSession: true, Resume: &agent.ResumeRequest{}},
		{DisableSession: true, Mode: agent.TurnModeOneShot}, {DisableSession: true, MaxOutputTokens: 1},
		{DisableSession: true, Tools: []agent.Tool{{Name: "delayed", LoadMode: agent.ToolLoadDeferred}}},
		{DisableSession: true, Tools: []agent.Tool{{Name: "approval", LoadMode: agent.ToolLoadImmediate, ApprovalRequired: true, Handler: func(context.Context, json.RawMessage) (string, error) { return "", nil }}}},
	} {
		if _, err = e.RunTurn(t.Context(), r); err == nil || errors.Is(err, codex.ErrNotInstalled) {
			t.Fatal("unsupported lifecycle reached daemon")
		}
	}
}

// Exercise the pinned executable, isolation handshake and tool replies through
// a private Unix socket. No ambient CLI, login, network port or API is used.
func TestNativeCodexContinuityAndExtraction(t *testing.T) {
	dir, err := os.MkdirTemp("/tmp", "ih-eino-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	sock := filepath.Join(dir, "rpc")
	l, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	bin := filepath.Join(dir, "cli")
	if err = os.WriteFile(bin, []byte("#!/bin/sh\n[ \"$*\" = 'app-server daemon start' ] && [ -z \"$OPENAI_API_KEY$CODEX_API_KEY\" ] || exit 1\necho '{\"socketPath\":\""+sock+"\"}'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("OPENAI_API_KEY", "unused")
	t.Setenv("CODEX_API_KEY", "unused")
	type obj = map[string]any
	var turns atomic.Int32
	srv := http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		defer c.Close()
		c.SetReadDeadline(time.Now().Add(4 * time.Second))
		rpc := func(method string, result obj) obj {
			var f struct {
				ID     int
				Method string
				Params obj
			}
			if err := c.ReadJSON(&f); err != nil || f.Method != method {
				t.Errorf("expected %s, got %s %v", method, f.Method, err)
				return nil
			}
			if result != nil {
				c.WriteJSON(obj{"id": f.ID, "result": result})
			}
			return f.Params
		}
		rpc("initialize", obj{})
		rpc("initialized", nil)
		rpc("account/read", obj{"account": obj{"type": "chatgpt"}})
		thread := rpc("thread/start", obj{"thread": obj{"id": "t", "ephemeral": true}, "isolatedDynamicTools": true,
			"modelProvider": "openai", "approvalPolicy": "never", "sandbox": obj{"type": "readOnly", "networkAccess": false}})
		if thread["isolatedDynamicTools"] != true || thread["ephemeral"] != true || thread["model"] != nil || thread["allowProviderModelFallback"] != false {
			t.Error("isolation or daemon model selection lost")
			return
		}
		turn := turns.Add(1)
		start := rpc("turn/start", obj{"turn": obj{"id": "u"}})
		tools, _ := thread["dynamicTools"].([]any)
		text := "done"
		if turn == 3 {
			text = `{"count":2}`
			img, _ := start["input"].([]any)
			if len(tools) != 0 || start["outputSchema"] == nil || len(img) != 3 || thread["developerInstructions"] != "count the items" {
				t.Error("extraction exposed tools or lost schema or inputs")
			}
		} else {
			if len(tools) != 2 || start["outputSchema"] != nil || start["effort"] != "medium" {
				t.Error("incorrect tool set or budget")
			}
			// Both adjacent integer IDs must reach the host. Only the repeated
			// edit of the second ID should reuse a receipt.
			for n, call := range []struct {
				name  string
				index int64
			}{
				{"edit", 9007199254740992},
				{"inspect", 2},
				{"edit", 9007199254740993},
				{"edit", 9007199254740993},
			} {
				c.WriteJSON(obj{"id": n + 20, "method": "item/tool/call", "params": obj{"threadId": "t", "turnId": "u", "callId": fmt.Sprint(n), "tool": call.name, "arguments": obj{"index": call.index}}})
				var got struct {
					ID     int
					Result struct {
						Success      bool
						ContentItems []struct{ Text string }
					}
				}
				want := fmt.Sprintf("receipt %d", call.index)
				if err := c.ReadJSON(&got); err != nil || got.ID != n+20 || !got.Result.Success || len(got.Result.ContentItems) != 1 || !strings.Contains(got.Result.ContentItems[0].Text, want) {
					t.Errorf("call %d lost receipt or started a new turn: %v", n, err)
					return
				}
			}
		}
		c.WriteJSON(obj{"method": "thread/tokenUsage/updated", "params": obj{"threadId": "t", "turnId": "u", "tokenUsage": obj{"total": obj{"inputTokens": 7, "outputTokens": 3}}}})
		c.WriteJSON(obj{"method": "item/agentMessage/delta", "params": obj{"threadId": "t", "turnId": "u", "itemId": "a", "delta": text}})
		c.WriteJSON(obj{"method": "turn/completed", "params": obj{"threadId": "t", "turn": obj{"id": "u", "status": "completed"}}})
	})}
	go srv.Serve(l)
	defer srv.Close()
	cfg := Config{Provider: ProviderCodex, Model: "codex", CodexBinary: bin, TimeoutMS: 5000, ReasoningEffort: "medium"}
	e, err := New(t.Context(), cfg, WithNativeCodexTools())
	if err != nil {
		t.Fatal(err)
	}
	keys := make(map[string]bool)
	for n := range 2 {
		var edited []int64
		var events []agent.Step
		var delta string
		makeTool := func(name, effect string) agent.Tool {
			return agent.Tool{Name: name, LoadMode: agent.ToolLoadImmediate, Effect: effect, InputSchema: obj{"type": "object", "properties": obj{"index": obj{"type": "integer"}}}, Handler: func(ctx context.Context, args json.RawMessage) (string, error) {
				var in struct{ Index int64 }
				if err := json.Unmarshal(args, &in); err != nil || string(args) != fmt.Sprintf(`{"index":%d}`, in.Index) {
					t.Errorf("unexpected tool input %s: %v", args, err)
				}
				if name == "inspect" && in.Index != 2 {
					t.Error("changed read input")
				}
				if name == "edit" {
					edited = append(edited, in.Index)
					key := agent.ToolInvocationKey(ctx)
					if key == "" || keys[key] {
						t.Error("missing or reused invocation key")
					}
					keys[key] = true
				}
				return fmt.Sprintf("receipt %d", in.Index), nil
			}}
		}
		req := &agent.TurnRequest{InvocationScope: fmt.Sprint(n), DisableSession: true, UserText: "item", Tools: []agent.Tool{makeTool("edit", agent.ToolEffectWrite), makeTool("inspect", agent.ToolEffectRead)},
			OnEvent: func(s agent.Step) { events = append(events, s) }, OnDelta: func(s string) { delta = s }}
		out, err := e.RunTurn(t.Context(), req)
		if err != nil {
			t.Fatal(err)
		}
		if len(edited) != 2 || edited[0] != 9007199254740992 || edited[1] != 9007199254740993 {
			t.Fatalf("unexpected edit targets %v", edited)
		}
		if req.Model != "" || out.Text != "done" || delta != "done" || out.Usage.InputTokens != 7 || out.ToolExposure.ModelCalls != 1 || out.ToolExposure.PeakToolCount != 2 ||
			len(events) != 7 || events[0].Kind != agent.StepToolStart || !events[6].Replayed ||
			len(out.Steps) != 4 || out.Steps[0].Replayed || out.Steps[2].Replayed || !out.Steps[3].Replayed {
			t.Fatalf("lost native evidence: %+v events=%v", out, events)
		}
	}
	text, err := GenerateStructured(t.Context(), cfg, extractRequest())
	if err != nil || text != `{"count":2}` || turns.Load() != 3 {
		t.Fatalf("isolated extraction %q %v turns=%d", text, err, turns.Load())
	}
}
