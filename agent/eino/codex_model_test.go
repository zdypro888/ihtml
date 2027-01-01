package einoengine

import (
	"strings"
	"testing"

	"github.com/cloudwego/eino/components/model"
	"github.com/cloudwego/eino/schema"
	"github.com/zdypro888/ihtml/agent"
)

func TestCodexModelInput(t *testing.T) {
	msg, err := UserMessage("analyze", []agent.InputAttachment{{Name: "a.txt", MIME: "text/plain", Data: []byte("attachment")}, {MIME: "image/png", Data: []byte("test-image")}})
	if err != nil {
		t.Fatal(err)
	}
	input := []*schema.Message{
		schema.SystemMessage("host instruction"), msg,
		{Role: schema.Assistant, ReasoningContent: "private", ToolCalls: []schema.ToolCall{{ID: "id", Type: "function", Function: schema.FunctionCall{Name: "read", Arguments: "{}"}, Extra: map[string]any{"secret": "private"}}}},
		{Role: schema.Tool, ToolCallID: "id", Content: "tool evidence"},
	}
	m := codexModel{name: "codex", tools: []*schema.ToolInfo{{Name: "read"}}}
	req, err := m.request(input)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(req.UserText, "private") || strings.Contains(req.UserText, "host instruction") || !strings.Contains(req.UserText, "tool evidence") || !strings.Contains(req.UserText, "attachment") || !strings.Contains(req.System, "host instruction") || len(req.InputAttachments) != 1 || string(req.InputAttachments[0].Data) != "test-image" || len(req.Tools) != 1 {
		t.Fatal("lost or leaked message context")
	}
	restricted, err := m.request(input, model.WithToolChoice(schema.ToolChoiceForbidden))
	if err != nil || len(restricted.Tools) != 0 {
		t.Fatal("summary exposed tools")
	}
	url := "https://example.org/image"
	msg.UserInputMultiContent[2].Image.URL = &url
	if _, err := m.request(input); err == nil {
		t.Fatal("accepted remote image")
	}
}

func TestCodexRejectsHardLimitBeforeInference(t *testing.T) {
	cfg := Config{Provider: " codex ", Model: "codex"}
	engine, err := New(t.Context(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = engine.RunTurn(t.Context(), &agent.TurnRequest{UserText: "hello", MaxOutputTokens: 7}); err != errCodexTokenLimit {
		t.Fatalf("RunTurn: %v", err)
	}
	m, err := NewChatModel(t.Context(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	input := []*schema.Message{schema.UserMessage("hi")}
	if _, err = m.Generate(t.Context(), input, model.WithMaxTokens(7)); err != errCodexTokenLimit {
		t.Fatalf("Generate: %v", err)
	}
	if _, err = m.Stream(t.Context(), input, model.WithMaxTokens(7)); err != errCodexTokenLimit {
		t.Fatalf("Stream: %v", err)
	}
}

func TestCodexNativeEvidence(t *testing.T) {
	var log evidenceLog
	for i := 0; i < 64; i++ {
		log.record(agent.Step{ToolName: "old", Result: strings.Repeat("x", 1024)})
	}
	log.record(agent.Step{ToolName: "large", Result: strings.Repeat("y", nativeEvidenceLimit)})
	log.record(agent.Step{ToolName: "lookup", ToolCallID: "id", Args: []byte(`{"key":"k"}`), Result: "marker88"})
	msg := schema.AssistantMessage("done", nil)
	log.attach(msg)
	if len(msg.Extra[nativeEvidenceKey].(string)) > nativeEvidenceLimit || msg.Content != "done" || len(msg.ToolCalls) > 0 {
		t.Fatal("invalid evidence projection")
	}
	m := codexModel{name: "codex"}
	req, err := m.request([]*schema.Message{msg, schema.UserMessage("follow up")})
	if err != nil || !strings.Contains(req.UserText, "marker88") || !strings.Contains(req.UserText, `"omitted":true`) || strings.Contains(req.System, "marker88") || strings.Contains(req.UserText, "yyyy") {
		t.Fatal("lost or exposed evidence", err)
	}
	msg.Role = schema.User
	req, err = m.request([]*schema.Message{msg, schema.UserMessage("another")})
	if err != nil || strings.Contains(req.UserText, "marker88") {
		t.Fatal("user supplied evidence accepted")
	}
}
