package main

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/zdypro888/ihtml"
	"github.com/zdypro888/ihtml/chat"
)

func TestCodexConfig(t *testing.T) {
	file, err := loadExampleFileConfig("ihtml.codex.json")
	if err != nil {
		t.Fatal(err)
	}
	parsed, enabled, err := file.chatConfig("", nil)
	if err != nil || !enabled || !parsed.ShowCodexQuota || !parsed.EnableAttachments || parsed.Provider != chat.ProviderCodex {
		t.Fatal("invalid Codex example", err)
	}
	cfg := codexConfig("", nil)
	if err := cfg.Validate(); err != nil {
		t.Fatal(err)
	}
	if cfg.Provider != chat.ProviderCodex || !cfg.EnableDeepAgent || !cfg.ConfirmWrites || !cfg.Stream {
		t.Fatal("incomplete Codex defaults")
	}
}
func TestLiveCodexCard(t *testing.T) {
	if os.Getenv("IHTML_CODEX_LIVE") != "1" {
		t.Skip()
	}
	b, err := chat.NewChecked(*codexConfig("", nil))
	if err != nil {
		t.Fatal(err)
	}
	catalog, err := b.Models(context.Background())
	if err != nil || !catalog.ModelReady || len(catalog.Models) == 0 {
		t.Fatal("model discovery failed", err)
	}
	for _, mode := range []string{"fast", "deep"} {
		t.Run(mode, func(t *testing.T) { testCard(t, b, mode) })
	}
}
func testCard(t *testing.T, b ihtml.ChatBackend, mode string) {
	h, err := ihtml.NewHandler(ihtml.NewMemoryStore(), ihtml.WithUserResolver(ihtml.DevelopmentUserResolver), ihtml.WithChatBackend(b))
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	server := httptest.NewServer(h)
	defer server.Close()
	ws, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/api/chat/ws?uid=test", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()
	ws.SetReadDeadline(time.Now().Add(150 * time.Second))
	send := func(ev ihtml.ChatClientEvent) *ihtml.ProposedToolCall {
		if err := ws.WriteJSON(ev); err != nil {
			t.Fatal(err)
		}
		var card *ihtml.ProposedToolCall
		for {
			var e ihtml.ChatStreamEvent
			if err := ws.ReadJSON(&e); err != nil {
				t.Fatal(err)
			}

			if len(e.ToolCalls) > 0 {
				card = &e.ToolCalls[0]
			}
			switch e.Type {
			case ihtml.ChatStreamConfirmationRequired:
				card = e.ToolCall
			case ihtml.ChatStreamTurnError:
				t.Fatal("turn failed", e.Error)
			case ihtml.ChatStreamAssistantDone:
				return card
			}
		}
	}
	card := send(ihtml.ChatClientEvent{Type: ihtml.ChatClientUserMessage, AgentMode: mode, Messages: []ihtml.ChatMessage{{Role: "user", Content: "请只调用一次 ui_item_put，在 items 数组中一次提交以下三个 Item，标题自拟，保留原始源码，不要添加或修改字符。id hello 类型 html 内容 <p class='fixture'>Hello</p>，id fixture-style 类型 css 内容 .ihtml-root .fixture{color:var(--ui-primary)}，id fixture-script 类型 js 内容 void 0; 。提交一次确认。"}}})
	if card == nil || card.ConfirmationToken == "" {
		t.Fatal("no signed card")
	}
	if items, err := h.ListItems(context.Background(), "test"); err != nil || len(items) != 0 {
		t.Fatal("unexpected state before confirmation", err)
	}
	send(ihtml.ChatClientEvent{Type: ihtml.ChatClientConfirmTool, ToolCall: card})
	items, err := h.ListItems(context.Background(), "test")
	if err != nil || len(items) != 3 {
		t.Fatal("unexpected item count after confirmation", len(items), err)
	}
	want := map[ihtml.ItemType]string{ihtml.ItemHTML: "<p class='fixture'>Hello</p>", ihtml.ItemCSS: ".ihtml-root .fixture{color:var(--ui-primary)}", ihtml.ItemJS: "void 0;"}
	for _, item := range items {
		if item.Content != want[item.Type] {
			t.Fatalf("unexpected content for %s", item.Type)
		}
		delete(want, item.Type)
	}
	if len(want) > 0 {
		t.Fatal("missing item type")
	}
}

// Exercise both routes on one WebSocket. The API side is local and unbilled.
func TestLiveDualModelIsolation(t *testing.T) {
	if os.Getenv("IHTML_CODEX_LIVE") != "1" {
		t.Skip()
	}
	var calls atomic.Int32
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.Method == "GET" {
			io.WriteString(w, `{"data":[{"id":"local"}]}`)
			return
		}
		body, err := io.ReadAll(r.Body)
		if err != nil || !strings.Contains(string(body), "api-probe") || strings.Contains(string(body), "marker-518") {
			t.Error("API request had unexpected context")
		}
		calls.Add(1)
		io.WriteString(w, `{"id":"test","object":"chat.completion","model":"local","choices":[{"index":0,"message":{"role":"assistant","content":"<p>api-ok</p>"},"finish_reason":"stop"}]}`)
	}))
	defer api.Close()
	cfg := chat.Config{Provider: chat.ProviderOpenAI, AllowModelSelect: true, EnableCodex: true, ShowCodexQuota: true, Model: "local", BaseURL: api.URL, OpenAIAPI: "chat_completions", EnableAttachments: true, ConfirmWrites: true}
	b, err := chat.NewChecked(cfg)
	if err != nil {
		t.Fatal(err)
	}
	info, err := b.Models(t.Context())
	if err != nil || info.CurrentModel != "codex:default" || len(info.Models) < 2 {
		t.Fatal("missing dual picker", err)
	}
	t.Logf("discovered %d models and %d quota windows", len(info.Models), len(info.CodexQuota))
	h, err := ihtml.NewHandler(ihtml.NewMemoryStore(), ihtml.WithUserResolver(ihtml.DevelopmentUserResolver), ihtml.WithChatBackend(b))
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	server := httptest.NewServer(h)
	defer server.Close()
	ws, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/api/chat/ws?uid=test", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()
	ws.SetReadDeadline(time.Now().Add(120 * time.Second))
	off := false
	send := func(model, text, want string, files ...ihtml.ChatAttachment) {
		ev := ihtml.ChatClientEvent{Type: ihtml.ChatClientUserMessage, ToolsEnabled: &off, Model: model, Messages: []ihtml.ChatMessage{{Role: "user", Content: text}}, Attachments: files}
		if err := ws.WriteJSON(ev); err != nil {
			t.Fatal(err)
		}
		for {
			var event ihtml.ChatStreamEvent
			if err := ws.ReadJSON(&event); err != nil {
				t.Fatal(err)
			}
			if event.Type == ihtml.ChatStreamTurnError {
				t.Fatal(event.Error)
			}
			if event.Type == ihtml.ChatStreamAssistantDone {
				if !strings.Contains(event.Message, want) {
					t.Fatal("unexpected response for", model)
				}
				return
			}
		}
	}
	send("codex:default", "Repeat the marker from this text file verbatim.", "marker-518", ihtml.ChatAttachment{Name: "probe.txt", MIME: "text/plain", Data: []byte("marker-518")})
	send("api:local", "api-probe", "api-ok")
	send("codex:default", "What exact marker was in my previous file?", "marker-518")
	if calls.Load() != 1 {
		t.Fatal("unexpected API billing route", calls.Load())
	}
}

func TestDualConfigPinsOfficialEndpoint(t *testing.T) {
	for _, raw := range []string{`{}`, `{"services":{"openai":{"api_key":"test","base_url":"https://example.org"}}}`} {
		if _, err := dualFromJSON([]byte(raw), "", nil); err == nil {
			t.Fatal("missing key or non-official origin accepted")
		}
	}
	cfg, err := dualFromJSON([]byte(`{"services":{"openai":{"api_key":"test"}}}`), "", nil)
	if err != nil || cfg.Validate() != nil || cfg.BaseURL != "https://api.openai.com/v1" || !cfg.EnableCodex || cfg.APIKey != "test" {
		t.Fatal("invalid dual configuration", err)
	}
}

func TestLiveCodexNativeReads(t *testing.T) {
	if os.Getenv("IHTML_CODEX_LIVE") != "1" {
		t.Skip()
	}
	cfg := codexConfig("", nil)
	cfg.MaxOutstandingOperations = 1
	b, err := chat.NewChecked(*cfg)
	if err != nil {
		t.Fatal(err)
	}
	h, err := ihtml.NewHandler(ihtml.NewMemoryStore(), ihtml.WithUserResolver(ihtml.DevelopmentUserResolver), ihtml.WithChatBackend(b))
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	for k, v := range map[string]string{"first": `"hidden-key-r47"`, "hidden-key-r47": `"sample-3779"`} {
		if err := h.KVSet(t.Context(), "test", k, []byte(v)); err != nil {
			t.Fatal(err)
		}
	}
	server := httptest.NewServer(h)
	defer server.Close()
	ws, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/api/chat/ws?uid=test", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()
	ws.SetReadDeadline(time.Now().Add(90 * time.Second))
	if err := ws.WriteJSON(ihtml.ChatClientEvent{Type: ihtml.ChatClientUserMessage, Messages: []ihtml.ChatMessage{{Role: "user", Content: "请用 ui_kv_get 读 first，再用查到的字符串作为键调用 ui_kv_get。只回复第二次得到的值。"}}}); err != nil {
		t.Fatal(err)
	}
	reads := 0
	followup := false
	for {
		var e ihtml.ChatStreamEvent
		if err := ws.ReadJSON(&e); err != nil {
			t.Fatal(err)
		}
		switch e.Type {
		case ihtml.ChatStreamToolResult:
			if e.ToolName == "ui_kv_get" {
				reads++
			}
		case ihtml.ChatStreamTurnError:
			t.Fatal(e.Error)
		case ihtml.ChatStreamAssistantDone:
			if followup {
				if reads != 2 || !strings.Contains(e.Message, "hidden-key-r47") {
					t.Fatalf("missing private evidence or repeated read (%d reads)", reads)
				}
				return
			}
			if reads != 2 || !strings.Contains(e.Message, "sample-3779") || strings.Contains(e.Message, "hidden-key-r47") {
				t.Fatalf("incomplete tool chain (%d reads)", reads)
			}
			followup = true
			if err := ws.WriteJSON(ihtml.ChatClientEvent{Type: ihtml.ChatClientUserMessage, Messages: []ihtml.ChatMessage{{Role: "user", Content: "不要调用工具。根据上一轮工具记录，只回复第一次 ui_kv_get 得到的字符串，也就是第二次读取时使用的键。"}}}); err != nil {
				t.Fatal(err)
			}
		}
	}
}
