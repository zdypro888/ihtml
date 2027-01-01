package codex

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"os"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/zdypro888/ihtml/agent"
)

func TestLive(t *testing.T) {
	if os.Getenv("IHTML_CODEX_LIVE") != "1" {
		t.Skip()
	}
	called := false
	r, err := (Engine{}).RunTurn(context.Background(), &agent.TurnRequest{System: "Use only supplied tools.", UserText: "Call scratch_status once and return only its exact result.", Tools: []agent.Tool{{Name: "scratch_status", Description: "Read marker", InputSchema: map[string]any{"type": "object", "properties": object{}}, Handler: func(context.Context, json.RawMessage) (string, error) { called = true; return "marker47", nil }}}})
	if err != nil || !called || r.Text != "marker47" {
		t.Fatalf("%v called=%v result=%v", err, called, r)
	}
}

func threadReply() object {
	return object{"thread": object{"id": "t", "ephemeral": true}, "isolatedDynamicTools": true,
		"modelProvider": "openai", "approvalPolicy": "never", "sandbox": object{"type": "readOnly", "networkAccess": false}}
}

func TestDaemon(t *testing.T) {
	for _, mode := range []string{"apiKey", "unisolated", "nonEphemeral", "ambient", "network", "writable", "approvals", "wrongProvider", "roots", "cancel", "stream", "native", "approval", "proposal", "foreign", "overflow"} {
		t.Run(mode, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			// Short path for Darwin's sockaddr_un.
			dir, err := os.MkdirTemp("/tmp", "ihtml-")
			if err != nil {
				t.Fatal(err)
			}
			defer os.RemoveAll(dir)
			path := dir + "/rpc"
			l, err := net.Listen("unix", path)
			if err != nil {
				t.Fatal(err)
			}
			done := make(chan struct{})
			srv := http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				defer close(done)
				c, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
				if err != nil {
					t.Error(err)
					return
				}
				defer c.Close()
				c.SetReadDeadline(time.Now().Add(4 * time.Second))
				read := func(method string) frame {
					var f frame
					if err := c.ReadJSON(&f); err != nil || f.Method != method {
						t.Errorf("want %s, got %s: %v", method, f.Method, err)
					}
					return f
				}
				reply := func(method string, v object) {
					f := read(method)
					if err := c.WriteJSON(object{"id": f.ID, "result": v}); err != nil {
						t.Error(err)
					}
				}
				reply("initialize", object{})
				read("initialized")
				auth := "chatgpt"
				if mode == "apiKey" {
					auth = mode
				}
				reply("account/read", object{"account": object{"type": auth}})
				if mode == "apiKey" {
					if _, _, err := c.ReadMessage(); err == nil {
						t.Error("unexpected thread")
					}
					return
				}
				thread := threadReply()
				reject := true
				switch mode {
				case "unisolated":
					thread["isolatedDynamicTools"] = false
				case "nonEphemeral":
					thread["thread"].(object)["ephemeral"] = false
				case "ambient":
					thread["instructionSources"] = []string{"project"}
				case "network":
					thread["sandbox"].(object)["networkAccess"] = true
				case "writable":
					thread["sandbox"].(object)["type"] = "workspaceWrite"
				case "approvals":
					thread["approvalPolicy"] = "on-request"
				case "wrongProvider":
					thread["modelProvider"] = "other"
				case "roots":
					thread["runtimeWorkspaceRoots"] = []string{"/tmp"}
				default:
					reject = false
				}
				reply("thread/start", thread)
				if reject {
					if _, _, err := c.ReadMessage(); err == nil {
						t.Error("unexpected turn")
					}
					return
				}
				reply("turn/start", object{"turn": object{"id": "a"}})
				if mode == "proposal" || mode == "approval" || mode == "native" {
					c.WriteJSON(object{"id": 101, "method": "item/tool/call", "params": object{"threadId": "t", "turnId": "a", "tool": "probe", "callId": "id", "arguments": object{}}})
					if mode != "native" {
						read("turn/interrupt")
						return
					}
					f := read("")
					var reply struct {
						Success      bool
						ContentItems []struct{ Type, Text string }
					}
					if string(f.ID) != "101" || json.Unmarshal(f.Result, &reply) != nil || !reply.Success || len(reply.ContentItems) != 1 || reply.ContentItems[0].Type != "inputText" || reply.ContentItems[0].Text != "ok" {
						t.Errorf("unexpected native response %s", f.Result)
					}
				}
				if mode == "foreign" {
					c.WriteJSON(object{"id": 101, "method": "item/tool/call", "params": object{"threadId": "wrong", "turnId": "a", "tool": "probe", "callId": "id", "arguments": object{}}})
					return
				}
				for _, d := range []string{"A", "B"} {
					c.WriteJSON(object{"method": "item/agentMessage/delta", "params": object{"threadId": "t", "turnId": "a", "itemId": "i", "delta": d}})
				}
				if mode == "cancel" {
					read("turn/interrupt")
					return
				}
				c.WriteJSON(object{"method": "turn/completed", "params": object{"threadId": "t", "turn": object{"id": "a", "status": "completed"}}})
			})}
			go srv.Serve(l)
			defer srv.Close()
			var snapshot string
			engine := Engine{socket: path}
			if mode == "overflow" {
				engine.MaxResponseBytes = 5
			}
			run := engine.RunTurn
			if mode == "proposal" {
				run = engine.Next
			}
			if mode == "native" || mode == "approval" {
				run = func(ctx context.Context, r *agent.TurnRequest) (*agent.TurnResult, error) {
					return engine.RunWithTools(ctx, r, func(_ context.Context, step agent.Step) (string, string, error) {
						if step.ToolCallID != "id" || step.ToolName != "probe" {
							t.Fatal(step)
						}
						if mode == "approval" {
							return "", "confirm", nil
						}
						return "ok", "", nil
					})
				}
			}
			out, err := run(ctx, &agent.TurnRequest{UserText: "hello", OnDelta: func(s string) {
				snapshot = s
				if mode == "cancel" {
					cancel()
				}
			}, Tools: []agent.Tool{{Name: "probe", InputSchema: object{"type": "object"}, Handler: func(context.Context, json.RawMessage) (string, error) {
				t.Fatal("foreign call executed")
				return "", nil
			}}}})
			select {
			case <-done:
			case <-time.After(5 * time.Second):
				t.Fatal("daemon stalled")
			}
			switch mode {
			case "proposal":
				if err != nil || len(out.Steps) != 1 || out.Steps[0].ToolName != "probe" {
					t.Fatal(out, err)
				}
			case "approval":
				if err != nil || out.Text != "confirm" || out.FinishReason != "approval_pending" || len(out.Steps) != 0 {
					t.Fatal(out, err)
				}
			case "stream", "native":
				if err != nil || out.Text != "AB" || snapshot != "AB" || len(out.Steps) != 0 {
					t.Fatal(out, snapshot, err)
				}
			case "cancel":
				if !errors.Is(err, context.Canceled) {
					t.Fatal(err)
				}
			default:
				if err == nil || errors.Is(err, context.DeadlineExceeded) {
					t.Fatal("expected rejection", err)
				}
			}
		})
	}
}

func TestLiveText(t *testing.T) {
	if os.Getenv("IHTML_CODEX_LIVE") != "1" {
		t.Skip()
	}
	out, err := (Engine{}).RunTurn(context.Background(), &agent.TurnRequest{DisableTools: true, UserText: "Return only the number provided in the prior message.", History: []agent.Message{{Role: agent.RoleUser, Content: "The number is 4527."}}})
	if err != nil || out.Text != "4527" {
		t.Fatal(out, err)
	}
}
