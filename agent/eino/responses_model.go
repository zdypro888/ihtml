package einoengine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	einomodel "github.com/cloudwego/eino/components/model"
	"github.com/cloudwego/eino/schema"
	sdk "github.com/openai/openai-go/v3"
	"github.com/openai/openai-go/v3/option"
	"github.com/openai/openai-go/v3/packages/param"
	"github.com/openai/openai-go/v3/responses"
	"github.com/zdypro888/ihtml/modelcap"
)

const responsesItemsKey = "nbco_responses_output_items"

type responsesCallOptions struct {
	DisableReasoning bool
	JSONOutput       bool
	structured       *StructuredRequest
	search           *WebSearchRequest
}

type responsesChatModel struct {
	client sdk.Client
	cfg    Config
	tools  []*schema.ToolInfo
}

var _ einomodel.ToolCallingChatModel = (*responsesChatModel)(nil)

func newResponsesChatModel(cfg Config) *responsesChatModel {
	opts := []option.RequestOption{
		option.WithAPIKey(cfg.APIKey),
		option.WithHTTPClient(providerHTTPClient(cfg)),
		// Agent retries already own the tool replay and rollback boundary.
		option.WithMaxRetries(0),
	}
	if cfg.AllowLocalResponses && cfg.APIKey == "" {
		opts = append(opts, option.WithHeaderDel("Authorization"))
	}
	base := strings.TrimSpace(cfg.BaseURL)
	if base == "" {
		base = "https://api.openai.com/v1"
	}
	opts = append(opts, option.WithBaseURL(strings.TrimRight(base, "/")+"/"))
	return &responsesChatModel{client: sdk.NewClient(opts...), cfg: cfg}
}

func (m *responsesChatModel) WithTools(tools []*schema.ToolInfo) (einomodel.ToolCallingChatModel, error) {
	clone := *m
	clone.tools = append([]*schema.ToolInfo(nil), tools...)
	return &clone, nil
}

func (m *responsesChatModel) request(input []*schema.Message, opts ...einomodel.Option) (responses.ResponseNewParams, error) {
	common := einomodel.GetCommonOptions(&einomodel.Options{Tools: m.tools}, opts...)
	call := einomodel.GetImplSpecificOptions[responsesCallOptions](nil, opts...)
	model := m.cfg.Model
	if common.Model != nil {
		model = *common.Model
	}
	items, err := responsesInput(input)
	if err != nil {
		return responses.ResponseNewParams{}, err
	}
	body := map[string]any{
		"model": model, "input": items, "store": false,
		"include": []string{"reasoning.encrypted_content"},
	}
	if m.cfg.ContextCompaction == "provider" {
		entry := map[string]any{"type": "compaction"}
		if m.cfg.SummarizeAfterTokens > 0 {
			entry["compact_threshold"] = m.cfg.SummarizeAfterTokens
		}
		body["context_management"] = []any{entry}
	}
	budget := m.cfg.MaxCompletionTokens
	if budget <= 0 {
		budget = m.cfg.MaxTokens
	}
	if common.MaxTokens != nil {
		budget = *common.MaxTokens
	}
	if budget > 0 {
		body["max_output_tokens"] = budget
	}
	profile := modelcap.OpenAI(model)
	effort := strings.TrimSpace(m.cfg.ReasoningEffort)
	if call.DisableReasoning {
		effort = "none"
	}
	effort = profile.Effort(effort)
	if effort != "" || m.cfg.ReasoningSummary != "" {
		reasoning := map[string]any{}
		if effort != "" {
			reasoning["effort"] = effort
		}
		if !call.DisableReasoning && effort != "none" && m.cfg.ReasoningSummary != "" {
			reasoning["summary"] = m.cfg.ReasoningSummary
		}
		body["reasoning"] = reasoning
	}
	if call.JSONOutput {
		body["text"] = map[string]any{"format": map[string]any{"type": "json_object"}}
	}
	if s := call.structured; s != nil {
		delete(body, "include")
		body["instructions"] = s.Instructions
		body["text"] = map[string]any{"format": map[string]any{
			"type": "json_schema", "strict": true, "name": s.Name, "schema": s.Schema,
		}}
	}
	if s := call.search; s != nil {
		delete(body, "include")
		body["instructions"], body["input"] = s.Instructions, s.Query
		body["tools"] = []any{map[string]any{"type": "web_search", "search_context_size": s.ContextSize}}
		body["tool_choice"], body["max_tool_calls"] = "required", s.MaxToolCalls
	}
	temperature := m.cfg.temperature()
	if common.Temperature != nil {
		temperature = common.Temperature
	}
	if temperature != nil && !profile.OmitTemperature {
		body["temperature"] = *temperature
	}
	tools := make([]any, 0, len(common.Tools))
	for _, tool := range common.Tools {
		if tool == nil {
			continue
		}
		parameters, err := tool.ParamsOneOf.ToJSONSchema()
		if err != nil {
			return responses.ResponseNewParams{}, fmt.Errorf("responses tool %s schema: %w", tool.Name, err)
		}
		// Existing tool schemas contain optional fields, unlike strict schemas.
		var params any = parameters
		if parameters == nil {
			params = map[string]any{"type": "object", "properties": map[string]any{}}
		}
		tools = append(tools, map[string]any{"type": "function", "name": tool.Name,
			"description": tool.Desc, "parameters": params, "strict": false})
	}
	if len(tools) > 0 {
		body["tools"] = tools
	}
	if common.ToolChoice != nil {
		switch *common.ToolChoice {
		case schema.ToolChoiceForbidden:
			body["tool_choice"] = "none"
		case schema.ToolChoiceForced:
			body["tool_choice"] = "required"
		case schema.ToolChoiceAllowed:
			body["tool_choice"] = "auto"
		}
		if *common.ToolChoice != schema.ToolChoiceForbidden && len(common.AllowedToolNames) > 0 {
			allowed := make([]any, 0, len(common.AllowedToolNames))
			for _, name := range common.AllowedToolNames {
				allowed = append(allowed, map[string]any{"type": "function", "name": name})
			}
			body["tool_choice"] = map[string]any{"type": "allowed_tools", "mode": body["tool_choice"], "tools": allowed}
		}
	}
	return param.Override[responses.ResponseNewParams](body), nil
}

func responsesInput(messages []*schema.Message) ([]any, error) {
	items := make([]any, 0, len(messages))
	for _, msg := range messages {
		if msg == nil {
			continue
		}
		replayed := map[string]bool{}
		hasMessage := false
		if msg.Role == schema.Assistant {
			// JSON strings survive both checkpoint and event-store round trips.
			if raw, ok := msg.Extra[responsesItemsKey]; ok {
				data, err := json.Marshal(raw)
				if err != nil {
					return nil, err
				}
				var reasoning []string
				if err := json.Unmarshal(data, &reasoning); err != nil {
					return nil, fmt.Errorf("responses reasoning metadata: %w", err)
				}
				for _, item := range reasoning {
					var decoded map[string]any
					if json.Unmarshal([]byte(item), &decoded) != nil {
						return nil, errors.New("invalid Responses reasoning item")
					}
					switch decoded["type"] {
					case "message":
						hasMessage = true
					case "compaction":
						if encrypted, ok := decoded["encrypted_content"].(string); !ok || encrypted == "" {
							return nil, errors.New("incomplete Responses compaction item")
						}
						// 仅保留最新压缩项之前的当前系统约束；旧工具正文已被官方不透明压缩项承接。
						retained := items[:0]
						for _, previous := range items {
							if message, ok := previous.(map[string]any); ok && (fmt.Sprint(message["role"]) == "system" || fmt.Sprint(message["role"]) == "developer") {
								retained = append(retained, previous)
							}
						}
						items = retained
					case "reasoning":
					case "function_call":
						id, _ := decoded["call_id"].(string)
						var found bool
						for _, call := range msg.ToolCalls {
							if call.ID == id {
								decoded["name"], decoded["arguments"] = call.Function.Name, call.Function.Arguments
								replayed[id], found = true, true
								break
							}
						}
						if !found {
							continue
						}
					default:
						return nil, errors.New("unsupported Responses replay item")
					}
					items = append(items, decoded)
				}
			}
		}
		if msg.Role == schema.Tool {
			items = append(items, map[string]any{"type": "function_call_output", "call_id": msg.ToolCallID, "output": msg.Content})
			continue
		}
		content := []any{}
		textType := "input_text"
		if msg.Role == schema.Assistant {
			textType = "output_text"
		}
		if msg.Content != "" && !hasMessage {
			content = append(content, map[string]any{"type": textType, "text": msg.Content})
		}
		for _, part := range msg.UserInputMultiContent {
			switch part.Type {
			case schema.ChatMessagePartTypeText:
				content = append(content, map[string]any{"type": "input_text", "text": part.Text})
			case schema.ChatMessagePartTypeImageURL:
				if part.Image == nil {
					return nil, errors.New("responses image has no image payload")
				}
				image := map[string]any{"type": "input_image", "image_url": part.Image.URL}
				if part.Image.Detail != "" {
					image["detail"] = part.Image.Detail
				}
				content = append(content, image)
			case schema.ChatMessagePartTypeFileURL:
				if part.File == nil || part.File.URL == nil || !strings.HasPrefix(*part.File.URL, "data:application/pdf;base64,") {
					return nil, errors.New("responses file requires a PDF data URL")
				}
				content = append(content, map[string]any{"type": "input_file", "filename": part.File.Name, "file_data": part.File.URL})
			default:
				return nil, fmt.Errorf("unsupported Responses input part %q", part.Type)
			}
		}
		for _, part := range msg.MultiContent {
			switch part.Type {
			case schema.ChatMessagePartTypeText:
				content = append(content, map[string]any{"type": textType, "text": part.Text})
			case schema.ChatMessagePartTypeImageURL:
				if part.ImageURL == nil {
					return nil, errors.New("responses image has no image payload")
				}
				content = append(content, map[string]any{"type": "input_image", "image_url": part.ImageURL.URL})
			default:
				return nil, fmt.Errorf("unsupported legacy Responses input part %q", part.Type)
			}
		}
		if len(content) > 0 {
			items = append(items, map[string]any{"type": "message", "role": msg.Role, "content": content})
		}
		for _, call := range msg.ToolCalls {
			if replayed[call.ID] {
				continue
			}
			items = append(items, map[string]any{"type": "function_call", "call_id": call.ID,
				"name": call.Function.Name, "arguments": call.Function.Arguments})
		}
	}
	return items, nil
}

type responsesOutput struct {
	Status            string `json:"status"`
	IncompleteDetails struct {
		Reason string `json:"reason"`
	} `json:"incomplete_details"`
	Output []struct {
		Type      string `json:"type"`
		Status    string `json:"status"`
		Role      string `json:"role"`
		CallID    string `json:"call_id"`
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
		Content   []struct {
			Type    string `json:"type"`
			Text    string `json:"text"`
			Refusal string `json:"refusal"`
		} `json:"content"`
		Summary []struct {
			Text string `json:"text"`
		} `json:"summary"`
	} `json:"output"`
	Usage struct {
		InputTokens  int `json:"input_tokens"`
		OutputTokens int `json:"output_tokens"`
		TotalTokens  int `json:"total_tokens"`
		InputDetails struct {
			CachedTokens int `json:"cached_tokens"`
		} `json:"input_tokens_details"`
		OutputDetails struct {
			ReasoningTokens int `json:"reasoning_tokens"`
		} `json:"output_tokens_details"`
	} `json:"usage"`
	Error struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

func responsesMessage(raw string) (*schema.Message, error) {
	var output responsesOutput
	if err := json.Unmarshal([]byte(raw), &output); err != nil {
		return nil, fmt.Errorf("decode Responses output: %w", err)
	}
	if output.Status != "completed" && output.Status != "incomplete" {
		return nil, fmt.Errorf("responses status %s: %s %s", output.Status, output.Error.Code, output.Error.Message)
	}
	var envelope struct {
		Output []json.RawMessage `json:"output"`
	}
	if err := json.Unmarshal([]byte(raw), &envelope); err != nil {
		return nil, err
	}
	msg := schema.AssistantMessage("", nil)
	var replay []string
	for i, item := range output.Output {
		switch item.Type {
		case "message":
			for _, part := range item.Content {
				if part.Type == "output_text" {
					msg.Content += part.Text
				}
				if part.Type == "refusal" {
					msg.Content += part.Refusal
				}
			}
		case "function_call":
			if output.Status == "incomplete" {
				continue
			}
			if item.CallID == "" || item.Name == "" || !json.Valid([]byte(item.Arguments)) {
				return nil, errors.New("responses returned an incomplete function call")
			}
			index := len(msg.ToolCalls)
			msg.ToolCalls = append(msg.ToolCalls, schema.ToolCall{Index: &index, ID: item.CallID, Type: "function",
				Function: schema.FunctionCall{Name: item.Name, Arguments: item.Arguments}})
		case "compaction":
			var compact struct {
				Encrypted string `json:"encrypted_content"`
			}
			if json.Unmarshal(envelope.Output[i], &compact) != nil || compact.Encrypted == "" {
				return nil, errors.New("responses returned an incomplete compaction item")
			}
		case "reasoning":
			for _, summary := range item.Summary {
				msg.ReasoningContent += summary.Text
			}
		default:
			return nil, fmt.Errorf("unsupported Responses output item %q", item.Type)
		}
		replay = append(replay, string(envelope.Output[i]))
	}
	msg.Extra = map[string]any{responsesItemsKey: replay}
	finish := "stop"
	if len(msg.ToolCalls) > 0 {
		finish = "tool_calls"
	}
	if output.Status == "incomplete" {
		// Never execute calls from a truncated response.
		msg.ToolCalls = nil
		switch output.IncompleteDetails.Reason {
		case "max_output_tokens":
			finish = "length"
		case "content_filter":
			finish = "content_filter"
		default:
			return nil, fmt.Errorf("responses incomplete: %s", output.IncompleteDetails.Reason)
		}
	}
	msg.ResponseMeta = &schema.ResponseMeta{FinishReason: finish, Usage: &schema.TokenUsage{
		PromptTokens: output.Usage.InputTokens, CompletionTokens: output.Usage.OutputTokens, TotalTokens: output.Usage.TotalTokens,
	}}
	msg.ResponseMeta.Usage.PromptTokenDetails.CachedTokens = output.Usage.InputDetails.CachedTokens
	msg.ResponseMeta.Usage.CompletionTokensDetails.ReasoningTokens = output.Usage.OutputDetails.ReasoningTokens
	return msg, nil
}

func (m *responsesChatModel) Generate(ctx context.Context, input []*schema.Message, opts ...einomodel.Option) (*schema.Message, error) {
	request, err := m.request(input, opts...)
	if err != nil {
		return nil, err
	}
	response, err := m.client.Responses.New(ctx, request)
	if err != nil {
		return nil, err
	}
	return responsesMessage(response.RawJSON())
}

func (m *responsesChatModel) Stream(ctx context.Context, input []*schema.Message, opts ...einomodel.Option) (*schema.StreamReader[*schema.Message], error) {
	request, err := m.request(input, opts...)
	if err != nil {
		return nil, err
	}
	streamCtx, cancel := context.WithCancel(ctx)
	stream := m.client.Responses.NewStreaming(streamCtx, request)
	if err := stream.Err(); err != nil {
		cancel()
		_ = stream.Close()
		return nil, err
	}
	reader, writer := schema.Pipe[*schema.Message](1)
	type streamEvent struct {
		raw string
		err error
	}
	events := make(chan streamEvent, 1)
	go func() {
		defer close(events)
		defer stream.Close()
		for stream.Next() {
			select {
			case events <- streamEvent{raw: stream.Current().RawJSON()}:
			case <-streamCtx.Done():
				return
			}
		}
		if err := stream.Err(); err != nil {
			select {
			case events <- streamEvent{err: err}:
			case <-streamCtx.Done():
			}
		}
	}()
	go func() {
		defer cancel()
		defer writer.Close()
		// Eino has no reader-close callback. Empty transport chunks detect closure
		// while the upstream is reasoning without producing visible deltas.
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		var sentText, sentReasoning string
		terminal := false
		for {
			var next streamEvent
			select {
			case <-ticker.C:
				if writer.Send(schema.AssistantMessage("", nil), nil) {
					return
				}
				continue
			case <-streamCtx.Done():
				writer.Send(nil, streamCtx.Err())
				return
			case value, ok := <-events:
				if !ok {
					writer.Send(nil, errors.New("responses stream ended without a terminal response"))
					return
				}
				next = value
			}
			if next.err != nil {
				writer.Send(nil, next.err)
				return
			}
			var event struct {
				Type     string          `json:"type"`
				Delta    string          `json:"delta"`
				Response json.RawMessage `json:"response"`
				Message  string          `json:"message"`
			}
			if err := json.Unmarshal([]byte(next.raw), &event); err != nil {
				writer.Send(nil, err)
				return
			}
			msg := schema.AssistantMessage("", nil)
			switch event.Type {
			case "response.output_text.delta":
				msg.Content = event.Delta
				sentText += event.Delta
			case "response.reasoning_summary_text.delta":
				msg.ReasoningContent = event.Delta
				sentReasoning += event.Delta
			case "response.completed", "response.incomplete", "response.failed":
				terminal = true
				msg, err = responsesMessage(string(event.Response))
				if err != nil {
					writer.Send(nil, err)
					return
				}
				if !strings.HasPrefix(msg.Content, sentText) || !strings.HasPrefix(msg.ReasoningContent, sentReasoning) {
					writer.Send(nil, errors.New("responses terminal output does not match streamed deltas"))
					return
				}
				msg.Content = strings.TrimPrefix(msg.Content, sentText)
				msg.ReasoningContent = strings.TrimPrefix(msg.ReasoningContent, sentReasoning)
			case "error":
				writer.Send(nil, fmt.Errorf("responses stream error: %s", event.Message))
				return
			default:
				continue
			}
			if closed := writer.Send(msg, nil); closed {
				return
			}
			if terminal {
				return
			}
		}
	}()
	return reader, nil
}

// 压缩项只留在模型专用回放状态，不把不透明内容送到 UI、摘要文本或业务工具。
func responsesCompactionCount(message *schema.Message) int {
	if message == nil {
		return 0
	}
	raw, err := json.Marshal(message.Extra[responsesItemsKey])
	if err != nil {
		return 0
	}
	var items []string
	if json.Unmarshal(raw, &items) != nil {
		return 0
	}
	count := 0
	for _, item := range items {
		var value struct {
			Type string `json:"type"`
		}
		if json.Unmarshal([]byte(item), &value) == nil && value.Type == "compaction" {
			count++
		}
	}
	return count
}
