package chat

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/zdypro888/ihtml"
)

func TestModelDiscoveryDoesNotSubstituteFirstCatalogEntry(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/models" {
			http.NotFound(w, r)
			return
		}
		fmt.Fprint(w, `{"data":[{"id":"text-embedding"},{"id":"chat"},{"id":"chat"},{"id":"\n"}]}`)
	}))
	defer srv.Close()
	for _, name := range []string{"", "server-locked-alias"} {
		b := New(Config{Provider: ProviderOpenAI, Model: name, AllowModelSelect: true, BaseURL: srv.URL + "/v1"})
		models, err := b.Models(t.Context())
		if err != nil || models.CurrentModel != name || strings.Join(models.Models, ",") != "text-embedding,chat" {
			t.Fatalf("catalog silently changed selection: %+v %v", models, err)
		}
	}
}

func TestStandaloneResponsesTurnsArePartitionedByEffectiveModel(t *testing.T) {
	t.Setenv("OPENAI_API_KEY", "unused-placeholder")
	type request struct{ model, body string }
	received := make(chan request, 6)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/responses" || r.Header.Get("Authorization") != "" {
			t.Error("unexpected protocol or authorization")
		}
		raw, _ := io.ReadAll(r.Body)
		var req struct {
			Model       string
			Reasoning   struct{ Effort string }
			Stream      bool
			Tools       []json.RawMessage
			Temperature *float64
		}
		if err := json.Unmarshal(raw, &req); err != nil || req.Reasoning.Effort != "medium" || req.Temperature != nil || len(req.Tools) == 0 {
			t.Errorf("bad request %s effort=%s temperature=%v tools=%d err=%v", req.Model, req.Reasoning.Effort, req.Temperature, len(req.Tools), err)
		}
		received <- request{req.Model, string(raw)}
		payload := `{"id":"r1","object":"response","status":"completed","output":[{"id":"m","type":"message","role":"assistant","content":[{"type":"output_text","text":"<p>done</p>"}]}]}`
		if req.Stream {
			w.Header().Set("Content-Type", "text/event-stream")
			fmt.Fprintf(w, "event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":%s}\n\n", payload)
		} else {
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprint(w, payload)
		}
	}))
	defer srv.Close()
	b := New(Config{Provider: ProviderOpenAI, BaseURL: srv.URL + "/v1", Model: "gpt-6.3-astra", AllowModelSelect: true, OpenAIAPI: "auto", ReasoningEffort: "medium", Stream: true, Temperature: 0.7})
	out := make(chan ihtml.ChatStreamEvent, 128)
	s := newIngressTestSession(t, b, ihtml.New(ihtml.NewMemoryStore()), "switch-model", func(ev ihtml.ChatStreamEvent) error { out <- ev; return nil })
	defer s.Close()
	for _, tc := range []struct {
		model, text string
		first       bool
	}{
		{"gpt-6.3-astra", "private-aaa", false}, {"gpt-6.1-sol", "private-bbb", false}, {"gpt-6.3-astra", "private-ccc", true},
	} {
		s.HandleEvent(t.Context(), &ihtml.ChatClientEvent{Type: ihtml.ChatClientUserMessage, Model: tc.model, Messages: []ihtml.ChatMessage{{Role: "user", Content: tc.text}}})
		deadline := time.After(4 * time.Second)
	loop:
		for {
			select {
			case ev := <-out:
				if ev.Type == ihtml.ChatStreamTurnError {
					t.Fatalf("standalone turn: %s", ev.Error)
				}
				if ev.Type == ihtml.ChatStreamAssistantDone {
					break loop
				}
			case <-deadline:
				t.Fatal("standalone turn stalled")
			}
		}
		select {
		case sent := <-received:
			if sent.model != tc.model || !strings.Contains(sent.body, tc.text) ||
				(tc.text != "private-aaa" && strings.Contains(sent.body, "private-aaa") != tc.first) ||
				(tc.text != "private-bbb" && strings.Contains(sent.body, "private-bbb")) {
				t.Fatalf("history mix-up: model=%s, aaa=%v bbb=%v ccc=%v", sent.model, strings.Contains(sent.body, "private-aaa"), strings.Contains(sent.body, "private-bbb"), strings.Contains(sent.body, "private-ccc"))
			}
		default:
			t.Fatal("no request")
		}
	}
}
