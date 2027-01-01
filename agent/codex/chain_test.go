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

// Two dependent reads must use one native turn, even across progress
// notifications. A repeated call ID is never a second authorization.
func TestNativeChain(t *testing.T) {
	for _, mode := range []string{"complete", "duplicate", "otherturn", "host", "check"} {
		t.Run(mode, func(t *testing.T) {
			dir, err := os.MkdirTemp("/tmp", "ih-test-")
			if err != nil {
				t.Fatal(err)
			}
			defer os.RemoveAll(dir)
			l, err := net.Listen("unix", dir+"/rpc")
			if err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			done := make(chan struct{})
			srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				defer close(done)
				c, err := new(websocket.Upgrader).Upgrade(w, r, nil)
				if err != nil {
					t.Error(err)
					return
				}
				defer c.Close()
				_ = c.SetReadDeadline(time.Now().Add(4 * time.Second))
				expect := func(method string) frame {
					var f frame
					if err := c.ReadJSON(&f); err != nil || f.Method != method {
						t.Errorf("want %s: %v, %s", method, err, f.Method)
					}
					return f
				}
				reply := func(f frame, result object) {
					if err := c.WriteJSON(object{"id": f.ID, "result": result}); err != nil {
						t.Error(err)
					}
				}
				reply(expect("initialize"), object{})
				expect("initialized")
				reply(expect("account/read"), object{"account": object{"type": "chatgpt"}})
				begin := expect("thread/start")
				var p struct {
					ApprovalPolicy, Sandbox         string
					Environments                    []any
					IsolatedDynamicTools, Ephemeral bool
					DynamicTools                    []struct{ Name string }
				}
				if json.Unmarshal(begin.Params, &p) != nil || !p.IsolatedDynamicTools || !p.Ephemeral ||
					p.Environments == nil || len(p.Environments) > 0 || p.Sandbox != "read-only" || p.ApprovalPolicy != "never" {
					t.Error("thread policy")
				}
				reply(begin, threadReply())
				if mode == "check" {
					if len(p.DynamicTools) != 0 {
						t.Error("probe exposed tools")
					}
					if _, _, err := c.ReadMessage(); err == nil {
						t.Error("probe started a turn")
					}
					return
				}
				if len(p.DynamicTools) != 1 || p.DynamicTools[0].Name != "read_detail" {
					t.Error("wrong tool list")
				}
				start := expect("turn/start")
				var input struct {
					OutputSchema struct{ Type string }
					Input        []struct{ Type, Text string }
				}
				if json.Unmarshal(start.Params, &input) != nil || input.OutputSchema.Type != "object" || len(input.Input) != 2 ||
					input.Input[1].Type != "text" {
					t.Error("missing typed output or input")
				}
				reply(start, object{"turn": object{"id": "a"}})
				for i, id := range []string{"a1", "a2"} {
					method := "item/tool/call"
					params := object{"threadId": "t", "turnId": "a", "callId": id, "tool": "read_detail", "arguments": object{"key": i}}
					if i == 1 {
						switch mode {
						case "duplicate":
							params["callId"] = "a1"
						case "otherturn":
							params["turnId"] = "b"
						case "host":
							method = "item/commandExecution/requestApproval"
						}
					}
					c.WriteJSON(object{"id": id, "method": method, "params": params})
					if i == 1 && mode != "complete" {
						expect("turn/interrupt")
						return
					}
					f := expect("")
					var result struct {
						Success      bool
						ContentItems []struct{ Text string }
					}
					if json.Unmarshal(f.Result, &result) != nil || !result.Success || len(result.ContentItems) != 1 ||
						result.ContentItems[0].Text != []string{"first", "second"}[i] {
						t.Error("incorrect tool result")
					}
				}
				c.WriteJSON(object{"method": "item/completed", "params": object{"threadId": "t", "turnId": "a", "item": object{"id": "final", "type": "agentMessage", "phase": "final_answer", "text": "done"}}})
				c.WriteJSON(object{"method": "turn/completed", "params": object{"threadId": "t", "turn": object{"id": "a", "status": "completed"}}})
			})}
			go srv.Serve(l)
			defer srv.Close()
			e := Engine{socket: dir + "/rpc", OutputSchema: object{"type": "object"}}
			calls := 0
			if mode == "check" {
				if err := e.Check(ctx); err != nil {
					t.Error(err)
				}
			} else {
				response, err := e.RunTurn(ctx, &agent.TurnRequest{UserText: "read", System: "Use only supplied tools.",
					InputAttachments: []agent.InputAttachment{{Name: "status", MIME: "text/plain", Data: []byte("ready")}},
					Tools: []agent.Tool{{Name: "read_detail", InputSchema: object{"type": "object"}, Handler: func(_ context.Context, p json.RawMessage) (string, error) {
						var args struct{ Key int }
						if json.Unmarshal(p, &args) != nil || args.Key != calls || calls >= 2 {
							t.Error("call out of order")
							return "", errors.New("bad call")
						}
						calls++
						return []string{"first", "second"}[calls-1], nil
					}}},
				})
				if mode == "complete" {
					if err != nil || response.Text != "done" || calls != 2 {
						t.Error(err, response, calls)
					}
				} else if err == nil || calls != 1 {
					t.Error("accepted forbidden request", err, calls)
				}
			}
			select {
			case <-done:
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
		})
	}
}
