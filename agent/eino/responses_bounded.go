package einoengine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/cloudwego/eino/components/model"
	"github.com/openai/openai-go/v3/option"
	"github.com/openai/openai-go/v3/responses"
)

// ResponsesStatusError deliberately omits any provider body or request data.
type ResponsesStatusError struct{ Code int }

func (e *ResponsesStatusError) Error() string { return fmt.Sprintf("responses HTTP %d", e.Code) }

// Bound reads before SDK decoding, even for non-2xx bodies. Provider
// errors can echo private input and must not enter host diagnostics.
func (m *responsesChatModel) postBounded(ctx context.Context, params responses.ResponseNewParams, limit int) ([]byte, error) {
	var resp *http.Response
	err := m.client.Post(ctx, "responses", params, &resp, option.WithMiddleware(func(r *http.Request, next option.MiddlewareNext) (*http.Response, error) {
		res, err := next(r)
		if err == nil && res.StatusCode != http.StatusOK {
			res.Body.Close()
			return nil, &ResponsesStatusError{Code: res.StatusCode}
		}
		return res, err
	}))
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, int64(limit)+1))
	if err != nil {
		return nil, err
	}
	if len(data) > limit {
		return nil, errors.New("responses envelope exceeds configured limit")
	}
	return data, nil
}

// WebSearchRequest only accepts a host-approved public query. No agent
// messages, tools, credentials or attachments may be supplied by the query.
type WebSearchRequest struct {
	Instructions     string
	Query            string
	ContextSize      string
	MaxToolCalls     int
	MaxResponseBytes int
}

// WebSearch returns the bounded Responses envelope for citation-aware hosts.
// Callers must validate search completion and citations before using results.
func WebSearch(ctx context.Context, cfg Config, req WebSearchRequest) (json.RawMessage, error) {
	cfg.Provider = strings.TrimSpace(cfg.Provider)
	if !cfg.usesResponses(cfg.Model) || strings.TrimSpace(req.Query) == "" || req.MaxToolCalls <= 0 || req.MaxResponseBytes <= 0 ||
		(cfg.MaxCompletionTokens <= 0 && cfg.MaxTokens <= 0) {
		return nil, errors.New("web search requires Responses, a query and explicit call, byte and token limits")
	}
	switch req.ContextSize {
	case "low", "medium", "high":
	default:
		return nil, errors.New("invalid search context size")
	}
	base, err := NewChatModel(ctx, cfg)
	if err != nil {
		return nil, err
	}
	m, ok := base.(*responsesChatModel)
	if !ok {
		return nil, errors.New("web search requires Responses")
	}
	params, err := m.request(nil, model.WrapImplSpecificOptFn(func(o *responsesCallOptions) { o.search = &req }))
	if err != nil {
		return nil, err
	}
	data, err := m.postBounded(ctx, params, req.MaxResponseBytes)
	if err != nil {
		return nil, err
	}
	if !json.Valid(data) {
		return nil, errors.New("invalid search response")
	}
	return data, nil
}
