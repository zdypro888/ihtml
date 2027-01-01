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
	out := dualCatalog(ihtml.ChatModels{CurrentModel: "same", Models: []string{"same", "other"}}, []string{"same"}, nil)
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

func TestCodexRuntimeSelection(t *testing.T) {
	b, err := NewChecked(Config{Provider: " codex "})
	if err != nil || b.cfg.Provider != ProviderCodex || b.cfg.Model != ProviderCodex {
		t.Fatal("provider normalization", err)
	}
	cfg := Config{Provider: ProviderOpenAI, BaseURL: "https://example.org", Model: "same", EnableCodex: true, AllowModelSelect: true}
	for name, want := range map[string]string{"api:same": ProviderOpenAI, "codex:same": ProviderCodex} {
		selected, err := selectTurnModel(cfg, name)
		if err != nil {
			t.Fatal(err)
		}
		req := runtimeConfigRequest(selected, "u", "s", AgentModeFast, true)
		if req.Provider != want || req.Model != "same" {
			t.Fatal(req)
		}
		limit := 100
		override := RuntimeConfigOverride{}
		if req.Provider == ProviderOpenAI {
			override.MaxTokens = &limit
		}
		if _, err := applyRuntimeConfigOverride(selected, override); err != nil {
			t.Fatal(err)
		}
	}
}

func TestCodexDiscoveryFailurePreservesExplicitAPI(t *testing.T) {
	out := dualCatalog(ihtml.ChatModels{CurrentModel: "local", ModelReady: true, ModelSelect: true}, []string{"partial"}, errors.New("login required"))
	if !out.CodexUnavailable || !out.ModelReady || out.CurrentModel != "codex:default" || !slices.Equal(out.Models, []string{"codex:default", "api:local"}) {
		t.Fatal(out)
	}
}
