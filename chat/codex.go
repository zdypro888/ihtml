package chat

import (
	"context"
	"errors"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/cloudwego/eino/schema"

	"github.com/zdypro888/ihtml"
	"github.com/zdypro888/ihtml/agent"
	"github.com/zdypro888/ihtml/agent/codex"
)

const (
	codexPrefix = "codex:"
	apiPrefix   = "api:"
)

// Only explicit api: selections can spend API credits in dual mode. Copy
// generation settings per turn so concurrent sessions never share overrides.
func selectDualModel(cfg Config, requested string) (Config, error) {
	if !cfg.AllowModelSelect {
		return cfg, errors.New("服务端未开启模型切换")
	}
	if name, ok := strings.CutPrefix(requested, apiPrefix); ok && strings.TrimSpace(name) != "" {
		cfg.Model = strings.TrimSpace(name)
		return cfg, nil
	}
	name, ok := strings.CutPrefix(requested, codexPrefix)
	if requested != "" && (!ok || strings.TrimSpace(name) == "") {
		return cfg, errors.New("请选择 codex: 或 api: 开头的模型。")
	}
	cfg.Provider = ProviderCodex
	cfg.Model = strings.TrimSpace(name)
	if cfg.Model == "" || cfg.Model == "default" {
		cfg.Model = ProviderCodex
	}
	cfg.EnableCodex = false
	cfg.BaseURL, cfg.APIKey, cfg.AuthToken, cfg.OpenAIAPI = "", "", "", ""
	cfg.ModelFactory = nil
	cfg.Temperature, cfg.TemperatureOverride, cfg.MaxTokens = 0, nil, 0
	cfg.Thinking, cfg.ThinkingBudgetTokens, cfg.ReasoningEffort = false, 0, ""
	return cfg, nil
}

func dualCatalog(out ihtml.ChatModels, models []string, discoveryErr error) ihtml.ChatModels {
	out.CodexUnavailable = discoveryErr != nil
	if out.CodexUnavailable {
		models = nil
	}
	apiDefault := out.CurrentModel
	apiModels := out.Models
	out.Provider = "codex+api"
	out.CurrentModel = codexPrefix + "default"
	out.Models = []string{out.CurrentModel}
	seen := map[string]bool{out.CurrentModel: true}
	add := func(prefix, name string) {
		if name == "" {
			return
		}
		value, err := normalizeModel(prefix + name)
		if err == nil && !seen[value] {
			out.Models = append(out.Models, value)
			seen[value] = true
		}
	}
	add(apiPrefix, apiDefault)
	for _, name := range models {
		add(codexPrefix, name)
	}
	for _, name := range apiModels {
		add(apiPrefix, name)
	}
	return out
}

func (b *Backend) ChatModelSelectionEnabled() bool { return b.cfg.AllowModelSelect }

func (b *Backend) Models(ctx context.Context) (ihtml.ChatModels, error) {
	return b.discoverModels(ctx, (codex.Engine{}).Discover), nil
}

// The local daemon and the API gateway are independent. Do not send the
// gateway configuration to Codex or wait for the gateway to start the CLI.
func (b *Backend) discoverModels(ctx context.Context, discover func(context.Context, bool) (codex.Catalog, error)) ihtml.ChatModels {
	var catalog codex.Catalog
	var discoveryErr error
	var wg sync.WaitGroup
	if b.cfg.EnableCodex || b.cfg.Provider == ProviderCodex {
		wg.Go(func() { catalog, discoveryErr = discover(ctx, b.cfg.ShowCodexQuota && b.cfg.AllowModelSelect) })
	}
	out := b.providerModels(ctx)
	wg.Wait()
	if b.cfg.EnableCodex {
		out = dualCatalog(out, catalog.Models, discoveryErr)
	} else if b.cfg.Provider == ProviderCodex {
		if discoveryErr != nil {
			out.ModelReady = false
			out.CodexUnavailable = true
		} else if out.ModelSelect {
			if out.CurrentModel == ProviderCodex && catalog.Default != "" {
				out.CurrentModel = catalog.Default
			}
			out.Models = catalog.Models
		}
	}
	if b.cfg.ShowCodexQuota && out.ModelSelect && !out.CodexUnavailable {
		for _, w := range catalog.Quota {
			out.CodexQuota = append(out.CodexQuota, ihtml.ChatQuotaWindow{UsedPercent: w.UsedPercent, Minutes: w.WindowDurationMins, ResetsAt: w.ResetsAt})
		}
	}
	return out
}

// Fast uses one App Server turn, with the same semantic handlers as API mode.
// Keep the model and tool budgets in force for each native continuation.
func nativeCodexTools(rt *runtime) codex.Dispatch {
	var calls atomic.Int64
	return func(ctx context.Context, step agent.Step) (result, final string, err error) {
		defer func() {
			if recover() != nil {
				result, final, err = "", "", errors.New("codex: tool execution failed")
			}
		}()
		if err = ctx.Err(); err != nil {
			return "", "", err
		}
		def, ok := findToolDef(step.ToolName)
		if !ok || def.Available != nil && !def.Available(rt) || def.Write && rt.access.ReadOnly {
			return "", "", ihtml.ErrAccessDenied
		}
		if n := calls.Add(1); rt.cfg.MaxIterations > 0 && n > int64(rt.cfg.MaxIterations) {
			return "", "", errModelCallBudget
		}
		msg := schema.AssistantMessage("", []schema.ToolCall{{ID: step.ToolCallID, Type: "function", Function: schema.FunctionCall{Name: step.ToolName, Arguments: string(step.Args)}}})
		if err := rt.budget.takeModelOutput(msg, &atomic.Int64{}); err != nil {
			return "", "", err
		}
		t := semanticTool{rt: rt, def: def}
		result, err = t.invoke(ctx, string(step.Args), step.ToolCallID)
		if err != nil {
			return "", "", err
		}
		if rt.timeline.isPaused() {
			return "", "变更已准备，尚未执行。请检查并确认操作卡。", nil
		}
		if err := rt.budget.takeModelCall(ctx); err != nil {
			return "", "", err
		}
		return result, "", nil
	}
}
