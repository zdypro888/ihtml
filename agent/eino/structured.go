package einoengine

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strings"

	"github.com/cloudwego/eino/components/model"
	"github.com/cloudwego/eino/schema"
	"github.com/santhosh-tekuri/jsonschema/v6"
	"github.com/zdypro888/ihtml/agent"
)

// StructuredRequest describes one tool-free extraction. The host selects and
// validates the attachments before calling GenerateStructured.
type StructuredRequest struct {
	Instructions string
	Text         string
	Attachments  []agent.InputAttachment
	Name         string
	Schema       map[string]any
	// ImageDetail is a Responses-only setting. Leave it empty for Codex.
	ImageDetail string
	// MaxResponseBytes bounds the Responses envelope and the final JSON on
	// either channel. Config.CodexMaxResponseBytes separately limits RPC events.
	MaxResponseBytes int
	// HostValidatesItems keeps an intact JSON object for hosts that validate
	// records independently. The provider still receives the strict schema.
	// The host must decode and check each item before trusting any content.
	HostValidatesItems bool
}

var schemaName = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
var errStructured = errors.New("missing, incomplete or invalid structured response")

// GenerateStructured performs one stateless request with no tools, history,
// retries or fallback provider. It also verifies the result against the same
// local-only schema by default. Item-wise validation requires explicit opt-in.
func GenerateStructured(ctx context.Context, cfg Config, req StructuredRequest) (string, error) {
	cfg.Provider = strings.TrimSpace(cfg.Provider)
	if !schemaName.MatchString(req.Name) || req.Schema == nil || req.MaxResponseBytes < 0 ||
		(strings.TrimSpace(req.Text) == "" && len(req.Attachments) == 0) {
		return "", errors.New("invalid structured request")
	}
	switch req.ImageDetail {
	case "", "auto", "low", "high", "original":
	default:
		return "", errors.New("invalid image detail")
	}
	if req.MaxResponseBytes == 0 {
		req.MaxResponseBytes = 512 << 10
	}
	if !cfg.usesResponses(cfg.Model) && cfg.Provider != ProviderCodex {
		return "", errors.New("structured requests require Responses or Codex")
	}
	contract, err := agent.CompileToolContract(agent.Tool{Contract: agent.ToolContract{OutputSchema: req.Schema}})
	if err != nil {
		return "", err
	}
	base, err := NewChatModel(ctx, cfg)
	if err != nil {
		return "", err
	}
	var text string
	switch m := base.(type) {
	case *responsesChatModel:
		text, err = m.structured(ctx, req)
	case *codexModel:
		if req.ImageDetail != "" {
			return "", errors.New("image detail is unsupported for Codex")
		}
		clone := *m
		clone.engine.OutputSchema = req.Schema
		out, callErr := clone.run(ctx, &agent.TurnRequest{
			Model: m.name, System: req.Instructions, UserText: req.Text, InputAttachments: req.Attachments,
			DisableSession: true, DisableTools: true,
		})
		if callErr != nil {
			return "", callErr
		}
		if out == nil || out.FinishReason != "stop" || len(out.Steps) != 0 {
			return "", errStructured
		}
		text = out.Text
	default:
		return "", errors.New("unsupported structured provider")
	}
	if err != nil {
		return "", err
	}
	if len(text) > req.MaxResponseBytes {
		return "", errStructured
	}
	value, err := jsonschema.UnmarshalJSON(strings.NewReader(text))
	if err != nil {
		return "", errStructured
	}
	if req.HostValidatesItems {
		if _, ok := value.(map[string]any); !ok {
			return "", errStructured
		}
	} else if contract.Validate(value) != nil {
		return "", errStructured
	}
	return text, nil
}

func (m *responsesChatModel) structured(ctx context.Context, req StructuredRequest) (string, error) {
	msg, err := UserMessage(req.Text, req.Attachments)
	if err != nil {
		return "", err
	}
	for _, part := range msg.UserInputMultiContent {
		if part.Image != nil {
			part.Image.Detail = schema.ImageURLDetail(req.ImageDetail)
		}
	}
	params, err := m.request([]*schema.Message{msg}, model.WrapImplSpecificOptFn(func(o *responsesCallOptions) {
		o.structured = &req
	}))
	if err != nil {
		return "", err
	}
	data, err := m.postBounded(ctx, params, req.MaxResponseBytes)
	if err != nil {
		return "", err
	}
	var result responsesOutput
	if json.Unmarshal(data, &result) != nil || result.Status != "completed" {
		return "", errStructured
	}
	var text string
	for _, item := range result.Output {
		if item.Type == "reasoning" {
			continue
		}
		if text != "" || item.Type != "message" || len(item.Content) != 1 ||
			(item.Status != "" && item.Status != "completed") || (item.Role != "" && item.Role != "assistant") ||
			item.Content[0].Type != "output_text" || item.Content[0].Refusal != "" || strings.TrimSpace(item.Content[0].Text) == "" {
			return "", errStructured
		}
		text = item.Content[0].Text
	}
	if text == "" {
		return "", errStructured
	}
	return text, nil
}
