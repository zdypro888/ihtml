package einoengine

import (
	"context"
	"encoding/json"
	"sync"
	"testing"

	"github.com/cloudwego/eino/schema"
	"github.com/zdypro888/ihtml/agent"
)

func TestToolEffectNumberIdentity(t *testing.T) {
	for _, effect := range []string{agent.ToolEffectWrite, agent.ToolEffectExecute} {
		t.Run(effect, func(t *testing.T) {
			tool := agent.Tool{Name: "update", Effect: effect, LoadMode: agent.ToolLoadImmediate}
			m, err := newTurnToolMiddleware(t.Context(), "batch", []agent.Tool{tool}, nil)
			if err != nil {
				t.Fatal(err)
			}
			key := func(args string) string {
				t.Helper()
				k, ok := m.effectCallKey(tool.Name, args)
				if !ok || k == "" {
					t.Fatal("missing invocation identity")
				}
				return k
			}
			for _, tc := range []struct {
				left, right string
				same        bool
			}{
				{`{"id":9007199254740992}`, `{"id":9007199254740993}`, false},
				{`{"id":18446744073709551614}`, `{"id":18446744073709551615}`, false},
				{`{"amount":0.10000000000000001}`, `{"amount":0.1}`, false},
				{`{"amount":1e-500}`, `{"amount":0}`, false},
				{`{"id":"123"}`, `{"id":123}`, false},
				{`{"id":1} {}`, `{"id":1}`, false},
				{`{"id":1,"values":[1.0,0.001]}`, `{ "values": [1e0,10e-4], "id":1.00 }`, true},
				{`{"ids":[-9007199254740993]}`, `{"ids":[-9.007199254740993e15]}`, true},
				{`{"value":1e99999999}`, `{"value":10e99999998}`, true},
			} {
				if same := key(tc.left) == key(tc.right); same != tc.same {
					t.Errorf("same identity for %s and %s = %v, want %v", tc.left, tc.right, same, tc.same)
				}
			}
			// A host can deliberately map UI aliases to one business operation.
			tool.NormalizeInput = func(json.RawMessage) json.RawMessage { return json.RawMessage(`{"id":9007199254740993}`) }
			m.tools[tool.Name] = tool
			if key(`{"alias":"a"}`) != key(`{"alias":"b"}`) {
				t.Fatal("ignored host normalization")
			}
		})
	}
}

// Ordinary numbers should retain their existing JSON spelling in invocation
// keys. In particular, do not expand large exponents into runs of zeroes.
func TestCanonicalEffectNumber(t *testing.T) {
	for input, want := range map[string]string{
		"100.00":                      "100",
		"-3.500E+1":                   "-35",
		"1.0200":                      "1.02",
		"0.0000010":                   "0.000001",
		"0.00000010":                  "1e-7",
		"1e20":                        "100000000000000000000",
		"1000000000000000000000":      "1e+21",
		"12345678901234567890123.400": "1.23456789012345678901234e+22",
		"1.000001e-4000":              "1.000001e-4000",
		"0e120000000":                 "0",
		"-0.00":                       "-0",
		"1.00e+999999999999999999999": "1.00e+999999999999999999999",
	} {
		got := canonicalEffectNumber(json.Number(input))
		if got.String() != want || canonicalEffectNumber(got) != got {
			t.Errorf("normalize %s = %s, want stable %s", input, got, want)
		}
	}
}

// The ADK filters duplicates in a single model message before dispatch. Verify
// the two original IDs survive that filter as well as the invocation guard.
func TestDeepDistinctWriteTargetsInOneMessage(t *testing.T) {
	const first, second = `{"id":9007199254740992}`, `{"id":9007199254740993}`
	state := &scriptedModelState{}
	state.fn = func(input []*schema.Message, _ []*schema.ToolInfo) (*schema.Message, error) {
		if input[len(input)-1].Role == schema.Tool {
			return finalResponse("final", "ok"), nil
		}
		return schema.AssistantMessage("", []schema.ToolCall{
			{ID: "first", Type: "function", Function: schema.FunctionCall{Name: "update", Arguments: first}},
			{ID: "second", Type: "function", Function: schema.FunctionCall{Name: "update", Arguments: second}},
			{ID: "duplicate", Type: "function", Function: schema.FunctionCall{Name: "update", Arguments: `{ "id" : 9007199254740993 }`}},
		}), nil
	}
	var mu sync.Mutex
	seen := map[string]int{}
	tool := agent.Tool{Name: "update", Effect: agent.ToolEffectWrite, LoadMode: agent.ToolLoadImmediate,
		InputSchema: map[string]any{"type": "object", "properties": map[string]any{"id": map[string]any{"type": "integer"}}, "required": []string{"id"}},
		Handler: func(ctx context.Context, args json.RawMessage) (string, error) {
			mu.Lock()
			seen[string(args)]++
			mu.Unlock()
			return "ok", nil
		},
	}
	e := newNativeTestEngine(&scriptedModel{state: state}, nil)
	_, err := e.RunTurn(t.Context(), &agent.TurnRequest{DisableSession: true, InvocationScope: "batch", UserText: "Update both", Tools: []agent.Tool{tool}})
	if err != nil {
		t.Fatal(err)
	}
	if len(seen) != 2 || seen[first] != 1 || seen[second] != 1 {
		t.Fatalf("unexpected write targets %v", seen)
	}
}
