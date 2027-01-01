package einoengine

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/zdypro888/ihtml/agent"
)

type extractTransport func(*http.Request) (*http.Response, error)

func (f extractTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func extractRequest() StructuredRequest {
	return StructuredRequest{
		Name: "count_items", Text: "untrusted payload", Instructions: "count the items",
		Schema: map[string]any{
			"type": "object", "properties": map[string]any{"count": map[string]any{"type": "integer"}},
			"required": []string{"count"}, "additionalProperties": false,
		},
		Attachments: []agent.InputAttachment{{MIME: "image/jpeg", Data: []byte("a")}, {MIME: "image/png", Data: []byte("b")}},
	}
}

func TestStructuredResponses(t *testing.T) {
	const valid = `{"count":2}`
	incomplete, foreign := responseText(valid), responseText(valid)
	incomplete["status"], foreign["role"] = "incomplete", "user"
	r := extractRequest()
	r.ImageDetail = "original"
	for _, tt := range []struct {
		name          string
		status        int
		reply         any
		host, success bool
	}{
		{"complete", 200, responseFixture("completed", responseReasoning(), responseText(valid)), false, true},
		{"partial", 200, responseFixture("incomplete", responseText(valid)), false, false},
		{"incompleteMessage", 200, responseFixture("completed", incomplete), false, false},
		{"wrongRole", 200, responseFixture("completed", foreign), false, false},
		{"two", 200, responseFixture("completed", responseText(valid), responseText(valid)), false, false},
		{"tool", 200, responseFixture("completed", responseText(valid), responseCall("mutate", "{}")), false, false},
		{"wrongType", 200, responseFixture("completed", responseText(`{"count":"many"}`)), false, false},
		{"hostChecksItems", 200, responseFixture("completed", responseText(`{"count":"many"}`)), true, true},
		{"invalidObject", 200, responseFixture("completed", responseText("[]")), true, false},
		{"trailing", 200, responseFixture("completed", responseText(valid+valid)), true, false},
		{"refused", 200, responseFixture("completed", map[string]any{"type": "message", "content": []any{map[string]any{"type": "refusal", "refusal": "private"}}}), false, false},
		{"overflow", 200, responseFixture("completed", responseText(valid+strings.Repeat(" ", 3000))), false, false},
		{"error", 429, map[string]any{"error": "private"}, false, false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			calls := 0
			transport := extractTransport(func(request *http.Request) (*http.Response, error) {
				calls++
				if request.Method != "POST" || request.URL.String() != "https://api.invalid/v1/responses" || request.Header.Get("Authorization") != "Bearer test" {
					t.Fatal("incorrect endpoint or credentials")
				}
				var body struct {
					Instructions   string
					Store          *bool
					Max            int `json:"max_output_tokens"`
					Tools, Include json.RawMessage
					Text           struct {
						Format struct {
							Strict     bool
							Name, Type string
							Schema     map[string]any
						}
					}
					Input []struct {
						Role    string
						Content []struct {
							Type, Detail, Text string
							URL                string `json:"image_url"`
						}
					}
				}
				if json.NewDecoder(request.Body).Decode(&body) != nil || body.Store == nil || *body.Store || body.Max != 77 || body.Instructions != r.Instructions ||
					body.Tools != nil || body.Include != nil || !body.Text.Format.Strict || body.Text.Format.Name != r.Name || body.Text.Format.Type != "json_schema" || body.Text.Format.Schema["type"] != "object" ||
					len(body.Input) != 1 || body.Input[0].Role != "user" || len(body.Input[0].Content) != 3 {
					t.Fatal("unexpected structured request")
				}
				c := body.Input[0].Content
				if c[0].Type != "input_text" || c[0].Text != r.Text || c[1].URL != "data:image/jpeg;base64,YQ==" || c[2].URL != "data:image/png;base64,Yg==" || c[1].Detail != "original" || c[2].Detail != "original" {
					t.Fatal("changed attachment order or resolution")
				}
				raw, _ := json.Marshal(tt.reply)
				return &http.Response{StatusCode: tt.status, Body: io.NopCloser(strings.NewReader(string(raw)))}, nil
			})
			cfg := Config{Provider: ProviderOpenAI, Model: "m", APIKey: "test", OpenAIAPI: "responses", BaseURL: "https://api.invalid/v1", MaxCompletionTokens: 77, HTTPClient: &http.Client{Transport: transport}}
			req := r
			req.MaxResponseBytes, req.HostValidatesItems = 2048, tt.host
			answer, err := GenerateStructured(t.Context(), cfg, req)
			if calls != 1 || (err == nil) != tt.success || (err != nil && (strings.Contains(err.Error(), "private") || answer != "")) || (tt.success && !tt.host && answer != valid) {
				t.Fatalf("unexpected structured result %q, err %v, attempts %d", answer, err, calls)
			}
		})
	}
}

func TestStructuredRejectsBeforeTransport(t *testing.T) {
	cfg := Config{Provider: ProviderOpenAI, Model: "m", APIKey: "test", OpenAIAPI: "responses", HTTPClient: &http.Client{Transport: extractTransport(func(*http.Request) (*http.Response, error) {
		t.Fatal("invalid configuration reached transport")
		return nil, context.Canceled
	})}}
	for _, change := range []func(*Config, *StructuredRequest){
		func(c *Config, r *StructuredRequest) { c.OpenAIAPI = "chat_completions" },
		func(c *Config, r *StructuredRequest) { c.APIKey = "" },
		func(c *Config, r *StructuredRequest) { c.Provider = ProviderCodex },
		func(c *Config, r *StructuredRequest) { r.Name = "invalid name" },
		func(c *Config, r *StructuredRequest) { r.Schema = nil },
		func(c *Config, r *StructuredRequest) {
			r.Schema = map[string]any{"$ref": "https://example.invalid/schema"}
		},
		func(c *Config, r *StructuredRequest) { r.ImageDetail = "unknown" },
		func(c *Config, r *StructuredRequest) { r.MaxResponseBytes = -1 },
	} {
		c, r := cfg, extractRequest()
		change(&c, &r)
		if _, err := GenerateStructured(t.Context(), c, r); err == nil {
			t.Fatal("invalid request accepted")
		}
	}
}
