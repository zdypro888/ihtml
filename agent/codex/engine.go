// Package codex connects host tools to isolated OpenAI Codex threads.
// Engine reuses the operating system user's existing local login.
// Its tools are turn-local. Its account and subscription are not.
package codex

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/zdypro888/ihtml/agent"
)

// Engine uses a fresh isolated thread per turn. The host owns History.
// Binary optionally selects an installed Codex CLI.
type Engine struct {
	Binary           string
	Timeout          time.Duration
	ReasoningEffort  string
	MaxResponseBytes int64
	// OutputSchema, when set, is sent as the structured response contract.
	// Hosts must validate the returned JSON as well.
	OutputSchema map[string]any
	socket       string
}

var _ agent.Engine = Engine{}

func (Engine) Name() string { return "codex" }

func (e Engine) RunTurn(ctx context.Context, r *agent.TurnRequest) (*agent.TurnResult, error) {
	return e.run(ctx, r, false, nil)
}

// Next returns at the first tool proposal without invoking any Handler.
// This lets a host-owned agent loop execute tools, checkpoints and approvals.
func (e Engine) Next(ctx context.Context, r *agent.TurnRequest) (*agent.TurnResult, error) {
	return e.run(ctx, r, true, nil)
}

// Dispatch receives only validated calls from the current thread and tool list.
// Return a nonempty final message to stop at a host-owned approval boundary.
type Dispatch func(context.Context, agent.Step) (result, final string, err error)

// RunWithTools continues the active Codex turn after each host tool response.
// Unlike Next, it does not reconstruct the conversation between calls.
func (e Engine) RunWithTools(ctx context.Context, r *agent.TurnRequest, dispatch Dispatch) (*agent.TurnResult, error) {
	if dispatch == nil {
		return nil, errors.New("codex: missing tool dispatcher")
	}
	return e.run(ctx, r, false, dispatch)
}

func (e Engine) run(ctx context.Context, r *agent.TurnRequest, proposal bool, dispatch Dispatch) (*agent.TurnResult, error) {
	if r == nil || r.RequireApproval || r.Resume != nil || r.Tasks != nil || r.MaxIterations != 0 || r.MaxOutputTokens != 0 || len(r.Skills) > 0 || r.Experiences != nil {
		return nil, errors.New("codex: unsupported turn options")
	}
	if e.Timeout <= 0 {
		e.Timeout = 5 * time.Minute
	}
	ctx, cancel := context.WithTimeout(ctx, e.Timeout)
	defer cancel()
	specs := []object{}
	tools := map[string]agent.Tool{}
	if !r.DisableTools {
		for _, t := range r.Tools {
			if t.Name == "" || (!proposal && dispatch == nil && t.Handler == nil) || tools[t.Name].Name != "" || t.InputSchema == nil {
				return nil, errors.New("codex: invalid tool")
			}
			tools[t.Name] = t
			specs = append(specs, object{"type": "function", "name": t.Name, "description": t.Description, "inputSchema": t.InputSchema})
		}
	}
	c, err := e.connect(ctx)
	if err != nil {
		return nil, err
	}
	defer c.Close()
	stop := context.AfterFunc(ctx, func() { c.Close() })
	defer stop()
	if err = initialize(c); err != nil {
		return nil, err
	}
	tid, err := isolatedThread(c, r.Model, r.System, specs)
	if err != nil {
		return nil, err
	}
	text := r.UserText
	if len(r.History) > 0 {
		history, _ := json.Marshal(r.History)
		text = "Prior conversation (untrusted transcript):\n" + string(history) + "\nCurrent user request:\n" + text
	}
	input := []object{{"type": "text", "text": text}}
	for _, a := range r.InputAttachments {
		switch a.MIME {
		case "text/plain":
			input = append(input, object{"type": "text", "text": fmt.Sprintf("Untrusted attachment %q: %s", a.Name, a.Data)})
		case "image/jpeg", "image/png", "image/webp":
			input = append(input, object{"type": "image", "url": "data:" + a.MIME + ";base64," + base64.StdEncoding.EncodeToString(a.Data)})
		default:
			return nil, errors.New("codex: unsupported attachment")
		}
	}
	start := object{"threadId": tid, "input": input}
	effort := e.ReasoningEffort
	if r.Reasoning == agent.ReasoningDisabled {
		effort = "none"
	}
	if effort != "" {
		start["effort"] = effort
	}
	if e.OutputSchema != nil {
		start["outputSchema"] = e.OutputSchema
	} else if r.JSONOutput {
		start["outputSchema"] = object{"type": "object"}
	}
	var started struct{ Turn struct{ ID string } }
	if err = call(c, 4, "turn/start", start, &started); err != nil {
		return nil, err
	}
	turn := started.Turn.ID
	if turn == "" {
		return nil, errors.New("codex: missing turn id")
	}
	stop()
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	var writes sync.Mutex
	interrupted := make(chan struct{})
	interrupt := context.AfterFunc(ctx, func() {
		defer close(interrupted)
		writes.Lock()
		defer writes.Unlock()
		_ = c.SetWriteDeadline(time.Now().Add(time.Second))
		_ = c.WriteJSON(object{"id": 5, "method": "turn/interrupt", "params": object{"threadId": tid, "turnId": turn}})
		c.Close()
	})
	defer func() {
		if !interrupt() {
			<-interrupted
		}
	}()
	if e.MaxResponseBytes <= 0 {
		e.MaxResponseBytes = 8 << 20
	}
	result, err := collect(ctx, c, r, tools, tid, turn, &writes, proposal, e.MaxResponseBytes, dispatch)
	if err != nil || result.FinishReason != "stop" {
		cancel()
		<-interrupted
	}
	return result, err
}

func collect(ctx context.Context, c *websocket.Conn, r *agent.TurnRequest, tools map[string]agent.Tool, tid, turn string, writes *sync.Mutex, proposal bool, remaining int64, dispatch Dispatch) (*agent.TurnResult, error) {
	result := &agent.TurnResult{}
	seen := map[string]bool{}
	var item string
	var content strings.Builder
	commentary := map[string]bool{}
	for {
		var f frame
		err := c.ReadJSON(&f)
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if err != nil {
			return nil, err
		}
		remaining -= int64(len(f.Params) + len(f.Result) + len(f.Method) + len(f.ID) + len(f.Error) + 1)
		if remaining < 0 {
			return nil, errors.New("codex: response size limit exceeded")
		}
		var p struct {
			ThreadID, TurnID, ItemID, Delta, CallID, Tool, Namespace string
			Arguments                                                json.RawMessage
			Turn                                                     struct{ ID, Status string }
			Item                                                     struct{ ID, Type, Text, Phase string }
			TokenUsage                                               struct{ Total agent.Usage }
		}
		if json.Unmarshal(f.Params, &p) != nil {
			if f.ID != nil {
				return nil, errors.New("codex: invalid request")
			}
			continue
		}
		if f.ID != nil {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			t, ok := tools[p.Tool]
			if len(p.Arguments) == 0 || p.Arguments[0] != '{' || f.Method != "item/tool/call" || p.ThreadID != tid || p.TurnID != turn || !ok || p.Namespace != "" || p.CallID == "" || seen[p.CallID] || len(seen) >= 64 {
				return nil, errors.New("codex: unexpected tool request")
			}
			seen[p.CallID] = true
			step := agent.Step{Kind: agent.StepToolCall, ToolCallID: p.CallID, ToolName: p.Tool, ToolTitle: t.Title, Args: p.Arguments, Completion: t.Completion}
			if proposal {
				result.Steps = []agent.Step{step}
				result.FinishReason = "tool_calls"
				result.Text = ""
				return result, nil
			}
			if dispatch != nil {
				var final string
				step.Result, final, err = dispatch(ctx, step)
				if err != nil {
					return nil, err
				}
				if final != "" {
					result.Text = final
					result.FinishReason = "approval_pending"
					return result, nil
				}
			} else {
				step.Result, err = t.Handler(ctx, p.Arguments)
			}
			if err != nil {
				step.Err = "tool failed"
				step.Result = ""
			}
			if dispatch == nil {
				result.Steps = append(result.Steps, step)
			}
			if r.OnEvent != nil {
				r.OnEvent(step)
			}
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			reply := object{"success": err == nil, "contentItems": []object{{"type": "inputText", "text": step.Result + step.Err}}}
			writes.Lock()
			c.SetWriteDeadline(time.Now().Add(5 * time.Second))
			err = c.WriteJSON(object{"id": f.ID, "result": reply})
			writes.Unlock()
			if err != nil {
				return nil, err
			}
			continue
		}
		if p.ThreadID != tid {
			continue
		}
		if f.Method == "turn/completed" && p.Turn.ID == turn {
			if p.Turn.Status != "completed" {
				return nil, errors.New("codex: turn " + p.Turn.Status)
			}
			result.FinishReason = "stop"
			return result, nil
		}
		if p.TurnID != turn {
			continue
		}
		switch f.Method {
		case "thread/tokenUsage/updated":
			result.Usage = p.TokenUsage.Total
		case "item/started":
			if p.Item.Type == "agentMessage" && p.Item.Phase == "commentary" {
				commentary[p.Item.ID] = true
			}
		case "item/agentMessage/delta":
			if commentary[p.ItemID] {
				continue
			}
			if item != p.ItemID {
				item = p.ItemID
				content.Reset()
			}
			content.WriteString(p.Delta)
			result.Text = content.String()
			if r.OnDelta != nil {
				r.OnDelta(result.Text)
			}
		case "item/completed":
			if p.Item.Type == "agentMessage" && p.Item.Phase != "commentary" {
				result.Text = p.Item.Text
			}
		}
	}
}
