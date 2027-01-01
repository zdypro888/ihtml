package chat

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"testing"

	"github.com/zdypro888/ihtml"
	"github.com/zdypro888/ihtml/agent"
)

func TestCodexDualSelection(t *testing.T) {
	cfg := Config{Provider: ProviderClaude, Model: "same", BaseURL: "https://example.org", AuthToken: "test-only", MaxTokens: 4096, Thinking: true, ThinkingBudgetTokens: 1024, AllowModelSelect: true, EnableCodex: true, ConfirmWrites: true}
	if err := cfg.Validate(); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"", "codex:default", "codex:same"} {
		c, err := selectTurnModel(cfg, name)
		if err != nil || c.Provider != ProviderCodex || c.BaseURL != "" || c.APIKey != "" || c.AuthToken != "" || c.Thinking || c.MaxTokens != 0 || c.ThinkingBudgetTokens != 0 || !c.ConfirmWrites {
			t.Fatal("failed to isolate Codex settings", err)
		}
		if historyModelScope(cfg) == historyModelScope(c) {
			t.Fatal("history crossed providers")
		}
	}
	for _, name := range []string{"plain", "api:", "codex:", "other:same"} {
		if _, err := selectTurnModel(cfg, name); err == nil {
			t.Fatal("ambiguous model chosen", name)
		}
	}
	api, err := selectTurnModel(cfg, "api:same")
	if err != nil || api.Provider != ProviderClaude || api.AuthToken != cfg.AuthToken || api.Model != "same" || !api.Thinking {
		t.Fatal("API setting lost")
	}
	out := dualCatalog(ihtml.ChatModels{CurrentModel: "same", Models: []string{"same", "other"}}, []string{"same"})
	if !slices.Equal(out.Models, []string{"codex:default", "api:same", "codex:same", "api:other"}) || out.CurrentModel != "codex:default" {
		t.Fatal(out)
	}
	cfg.AllowModelSelect = false
	if cfg.Validate() == nil {
		t.Fatal("dual mode accepted a locked selector")
	}
}

func TestCodexValidation(t *testing.T) {
	for _, cfg := range []Config{{APIKey: "invalid"}, {AuthToken: "invalid"}, {BaseURL: "https://example.org"}, {OpenAIAPI: "responses"}, {MaxTokens: 1}, {EnableCodex: true}, {Thinking: true}, {Temperature: 1}} {
		cfg.Provider = ProviderCodex
		if cfg.Validate() == nil {
			t.Fatal("unsupported config accepted")
		}
	}
}

func TestCodexNativeApproval(t *testing.T) {
	rt, _, svc := newTestRuntime(t)
	rt.cfg.AllowUnconfirmedItemWrites = false
	dispatch := nativeCodexTools(rt)
	step := agent.Step{ToolCallID: "upstream-id", ToolName: "ui_item_put", Args: json.RawMessage(`{"items":[{"id":"x","type":"html","content":"x"}]}`)}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, _, err := dispatch(ctx, step); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	ctx = context.Background()
	rt.access.ReadOnly = true
	if _, _, err := dispatch(ctx, step); !errors.Is(err, ihtml.ErrAccessDenied) {
		t.Fatal(err)
	}
	rt.access.ReadOnly = false
	result, final, err := dispatch(ctx, step)
	pending := rt.timeline.pendingCalls()
	if err != nil || result != "" || final == "" || len(pending) != 1 || pending[0].ID != step.ToolCallID || pending[0].ConfirmationNonce == "" {
		t.Fatal(result, final, pending, err)
	}
	if items, err := svc.ListItems(ctx, rt.user); err != nil || len(items) != 0 {
		t.Fatal(items, err)
	}
}
