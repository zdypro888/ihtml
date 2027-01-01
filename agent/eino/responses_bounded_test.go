package einoengine

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestWebSearchIsBoundedAndProviderExplicit(t *testing.T) {
	const payload = `{"status":"completed","output":[{"type":"web_search_call","status":"completed"}]}`
	var calls int
	code := http.StatusOK
	tr := extractTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		var body struct {
			Instructions, Input string
			Store               *bool
			Tools               []struct {
				Type string
				Size string `json:"search_context_size"`
			}
			Choice        string `json:"tool_choice"`
			Calls         int    `json:"max_tool_calls"`
			Tokens        int    `json:"max_output_tokens"`
			Include, Text json.RawMessage
		}
		if json.NewDecoder(r.Body).Decode(&body) != nil || body.Instructions != "find sources" || body.Input != "public topic" || body.Store == nil || *body.Store ||
			len(body.Tools) != 1 || body.Tools[0].Type != "web_search" || body.Tools[0].Size != "low" || body.Choice != "required" ||
			body.Calls != 2 || body.Tokens != 200 || body.Include != nil || body.Text != nil {
			t.Fatal("incorrect tool, query or bounds")
		}
		data := payload
		if code != 200 {
			data = "private provider details"
		}
		return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(data))}, nil
	})
	cfg := Config{Provider: ProviderOpenAI, OpenAIAPI: "responses", APIKey: "test", BaseURL: "https://example.invalid/v1", Model: "m", MaxCompletionTokens: 200, HTTPClient: &http.Client{Transport: tr}}
	req := WebSearchRequest{Instructions: "find sources", Query: "public topic", ContextSize: "low", MaxToolCalls: 2, MaxResponseBytes: len(payload)}
	for _, change := range []func(*Config, *WebSearchRequest){
		func(c *Config, r *WebSearchRequest) { *c = Config{Provider: ProviderCodex, Model: "codex"} },
		func(c *Config, r *WebSearchRequest) { c.MaxCompletionTokens = 0 },
		func(c *Config, r *WebSearchRequest) { r.Query = " " },
		func(c *Config, r *WebSearchRequest) { r.ContextSize = "other" },
		func(c *Config, r *WebSearchRequest) { r.MaxToolCalls = 0 },
		func(c *Config, r *WebSearchRequest) { r.MaxResponseBytes = 0 },
	} {
		c, r := cfg, req
		change(&c, &r)
		if _, err := WebSearch(t.Context(), c, r); err == nil || calls != 0 {
			t.Fatal("invalid search or provider accepted")
		}
	}
	if got, err := WebSearch(t.Context(), cfg, req); err != nil || string(got) != payload || calls != 1 {
		t.Fatalf("unexpected search result: %v", err)
	}
	req.MaxResponseBytes--
	if _, err := WebSearch(t.Context(), cfg, req); err == nil || calls != 2 {
		t.Fatal("oversized result returned")
	}
	code = 429
	_, err := WebSearch(t.Context(), cfg, req)
	var failure *ResponsesStatusError
	if !errors.As(err, &failure) || failure.Code != code || strings.Contains(err.Error(), "private") || calls != 3 {
		t.Fatalf("retry or unfiltered response: %v", err)
	}
}
