package einoengine

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"

	"github.com/cloudwego/eino/adk"
	einomodel "github.com/cloudwego/eino/components/model"
	"github.com/cloudwego/eino/schema"
	ai "github.com/zdypro888/ihtml/agent"
	"github.com/zdypro888/ihtml/modelcap"
)

const (
	ProviderCodex         = "codex"
	ProviderOpenAI        = "openai"
	ProviderClaude        = "claude"
	EngineEino            = "eino"
	ToolSearchReminderKey = einoToolSearchReminderKey
)

// Config belongs to the runtime, not to a host's database or secret loader.
// Credentials must be resolved explicitly by the host before construction.
type Config struct {
	// AllowLocalResponses permits an explicitly unauthenticated Responses
	// endpoint on loopback. The SDK must not fall back to environment keys.
	AllowLocalResponses bool `json:"-"`
	// QuoteModel 由可信宿主实现可靠的调用消耗上界；没有报价时 token/费用硬额度拒绝调用。
	QuoteModel func(context.Context, ModelBudgetRequest) (ai.TaskGoalCharge, error) `json:"-"`

	AgentName             string `json:"agent_name,omitempty"`
	AgentDescription      string `json:"agent_description,omitempty"`
	EnableWriteTodos      bool   `json:"enable_write_todos,omitempty"`
	EnableGeneralSubAgent bool   `json:"enable_general_subagent,omitempty"`
	// CodexBinary pins an operator-selected executable. Empty uses local discovery.
	CodexBinary           string  `json:"-"`
	CodexMaxResponseBytes int64   `json:"-"`
	Provider              string  `json:"provider"`
	OpenAIAPI             string  `json:"openai_api,omitempty"`
	APIKey                string  `json:"api_key"`
	BaseURL               string  `json:"base_url"`
	Model                 string  `json:"model"`
	MaxTokens             int     `json:"max_tokens"`
	MaxCompletionTokens   int     `json:"max_completion_tokens"`
	ReasoningEffort       string  `json:"reasoning_effort"`
	ReasoningSummary      string  `json:"reasoning_summary,omitempty"`
	Temperature           float32 `json:"temperature"`
	// TemperatureOverride distinguishes an explicit zero from an unset value.
	TemperatureOverride *float32 `json:"-"`
	TimeoutMS           int      `json:"timeout_ms"`
	MaxTurns            int      `json:"max_turns"`
	// ContextCompaction=provider 使用 Responses 原生压缩；未指定阈值时交由服务端决定。
	ContextCompaction      string `json:"context_compaction,omitempty"`
	SummarizeAfterTokens   int    `json:"summarize_after_tokens"`
	SummarizeAfterMessages int    `json:"summarize_after_messages"`
	// SessionNamespace must distinguish hosts sharing one runtime store.
	SessionNamespace string `json:"session_namespace,omitempty"`
	// ValidateSessionID optionally narrows IDs accepted for durable sessions.
	ValidateSessionID func(string) bool `json:"-"`
	// HTTPClient is an explicit host transport override. The default refuses
	// redirects so credentials cannot move to another endpoint.
	HTTPClient *http.Client `json:"-"`
}

// RuntimeStore is private Agent working memory, never the product transcript.
// The host owns its lifecycle, migration and tenant isolation.
type RuntimeStore interface {
	adk.SessionEventStore[*schema.Message]
	adk.CheckPointStore
	adk.CheckPointDeleter
}

// NewChatModel exposes the same Responses/Chat/Claude transport to hosts that
// already own an Eino agent. It does not create another agent or session store.
func NewChatModel(ctx context.Context, cfg Config) (einomodel.ToolCallingChatModel, error) {
	cfg.Provider = strings.TrimSpace(cfg.Provider)
	if err := validateConfig(cfg); err != nil {
		return nil, err
	}
	cfg.TemperatureOverride = cfg.temperature()
	return newChatModel(ctx, cfg)
}

func validateConfig(cfg Config) error {
	if cfg.CodexBinary != "" && (cfg.Provider != ProviderCodex || !filepath.IsAbs(cfg.CodexBinary) || strings.ContainsRune(cfg.CodexBinary, 0)) {
		return errors.New("codex binary requires a Codex provider and an absolute path")
	}
	if cfg.ContextCompaction != "" && cfg.ContextCompaction != "eino" && cfg.ContextCompaction != "provider" {
		return errors.New("unsupported context compaction mode")
	}
	if cfg.ContextCompaction == "provider" && (cfg.Provider != ProviderOpenAI || cfg.OpenAIAPI != "responses" || cfg.SummarizeAfterMessages != 0) {
		return errors.New("provider compaction requires Responses and no local message trigger")
	}
	if cfg.SummarizeAfterTokens < 0 || cfg.SummarizeAfterMessages < 0 {
		return errors.New("compaction thresholds must be nonnegative")
	}
	if cfg.ReasoningSummary != "" && cfg.ReasoningSummary != "auto" && cfg.ReasoningSummary != "concise" && cfg.ReasoningSummary != "detailed" {
		return errors.New("unsupported reasoning summary")
	}
	if cfg.Provider == ProviderCodex {
		if cfg.APIKey != "" || cfg.BaseURL != "" || cfg.HTTPClient != nil || cfg.AllowLocalResponses || cfg.OpenAIAPI != "" {
			return errors.New("codex requires local ChatGPT login without API settings")
		}
		if cfg.Temperature != 0 || cfg.TemperatureOverride != nil || cfg.MaxTokens != 0 || cfg.MaxCompletionTokens != 0 || cfg.ReasoningSummary != "" {
			return errors.New("unsupported Codex generation settings")
		}
	} else if strings.TrimSpace(cfg.APIKey) == "" {
		base, err := url.Parse(cfg.BaseURL)
		if !cfg.AllowLocalResponses || cfg.APIKey != "" || cfg.Provider != ProviderOpenAI || cfg.OpenAIAPI != modelcap.Responses || err != nil ||
			(!strings.EqualFold(base.Hostname(), "localhost") && !net.ParseIP(base.Hostname()).IsLoopback()) {
			return errors.New("agent requires an explicit API key")
		}
	}
	if strings.TrimSpace(cfg.Model) == "" {
		return errors.New("agent requires a model")
	}
	if cfg.Provider != ProviderCodex && cfg.Provider != ProviderOpenAI && cfg.Provider != ProviderClaude {
		return errors.New("unsupported agent provider")
	}
	if cfg.OpenAIAPI != "" && cfg.OpenAIAPI != modelcap.Auto && cfg.OpenAIAPI != "chat_completions" && cfg.OpenAIAPI != "responses" {
		return errors.New("unsupported OpenAI API")
	}
	if cfg.OpenAIAPI != "" && cfg.Provider != ProviderOpenAI {
		return errors.New("OpenAI API selection requires OpenAI provider")
	}
	if cfg.BaseURL != "" {
		base, err := url.Parse(cfg.BaseURL)
		if err != nil || base.Host == "" || (base.Scheme != "https" && base.Scheme != "http") || base.User != nil || base.RawQuery != "" || base.Fragment != "" {
			return errors.New("agent base URL must be an HTTP(S) directory without credentials, query or fragment")
		}
	}
	return nil
}

// Resolve after the turn's model override, including overrides back to a
// gateway that implements only Chat Completions.
func (cfg Config) modelName(name string) string {
	if name = strings.TrimSpace(name); name != "" {
		return name
	}
	return strings.TrimSpace(cfg.Model)
}
func (cfg Config) usesResponses(model string) bool {
	return cfg.Provider == ProviderOpenAI && modelcap.OpenAI(cfg.modelName(model)).API(cfg.OpenAIAPI) == modelcap.Responses
}

func (cfg Config) temperature() *float32 {
	if cfg.TemperatureOverride != nil {
		t := *cfg.TemperatureOverride
		return &t
	}
	if cfg.Temperature > 0 {
		return &cfg.Temperature
	}
	return nil
}

func providerHTTPClient(cfg Config) *http.Client {
	if cfg.HTTPClient != nil {
		return cfg.HTTPClient
	}
	return &http.Client{Timeout: chatHTTPTimeout(cfg.TimeoutMS), CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

func validSessionID(id string) bool {
	return strings.TrimSpace(id) != "" && len(id) <= 512 && !strings.ContainsAny(id, "\x00\r\n")
}
