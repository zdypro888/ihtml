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
