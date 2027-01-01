package chat

import (
	"context"
	"net/http"
	"net/http/httptest"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"github.com/zdypro888/ihtml/agent/codex"
)

func TestModelsSkipsDiscoveryWhenModelSelectionIsDisabled(t *testing.T) {
	var requests atomic.Int64
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		requests.Add(1)
	}))
	defer server.Close()

	backend := New(Config{
		Provider: ProviderOpenAI, BaseURL: server.URL + "/v1", APIKey: "provider-secret",
		Model: "server-locked", AllowModelSelect: false,
	})
	models, err := backend.Models(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if requests.Load() != 0 {
		t.Fatalf("server-locked model triggered %d discovery requests", requests.Load())
	}
	if models.CurrentModel != "server-locked" || models.ModelSelect || len(models.Models) != 0 {
		t.Fatalf("models = %#v", models)
	}
}

func TestModelDiscoveryRejectsCrossOriginRedirectBeforeCredentialLeak(t *testing.T) {
	var leaked atomic.Int64
	target := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, request *http.Request) {
		if request.Header.Get("Authorization") != "" {
			leaked.Add(1)
		}
	}))
	defer target.Close()

	source := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		http.Redirect(response, request, target.URL+"/models", http.StatusTemporaryRedirect)
	}))
	defer source.Close()

	backend := New(Config{
		Provider: ProviderOpenAI, BaseURL: source.URL + "/v1", APIKey: "provider-secret",
		Model: "selectable", AllowModelSelect: true,
	})
	if _, err := backend.Models(context.Background()); err != nil {
		t.Fatal(err)
	}
	if leaked.Load() != 0 {
		t.Fatal("model discovery followed a cross-origin redirect with provider credentials")
	}
}

func TestDualDiscoveryOverlapsAndKeepsQuotaOptional(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	gateway, daemon := make(chan struct{}), make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/ollama/api/ps" {
			t.Errorf("unexpected discovery path %q", r.URL.Path)
			w.WriteHeader(404)
			return
		}
		close(gateway)
		select {
		case <-daemon:
			_, _ = w.Write([]byte(`{"models":[{"model":"remote"}]}`))
		case <-ctx.Done():
			t.Error("API discovery blocked waiting for Codex")
		}
	}))
	defer srv.Close()
	b := New(Config{Provider: ProviderOpenAI, BaseURL: srv.URL + "/v1", Model: "configured", EnableCodex: true, AllowModelSelect: true})
	out := b.discoverModels(ctx, func(ctx context.Context, quota bool) (codex.Catalog, error) {
		if quota {
			t.Error("quota request without opt-in")
		}
		close(daemon)
		select {
		case <-gateway:
			return codex.Catalog{Models: []string{"local"}}, nil
		case <-ctx.Done():
			return codex.Catalog{}, ctx.Err()
		}
	})
	if out.CodexUnavailable || !slices.Equal(out.Models, []string{"codex:default", "api:configured", "codex:local", "api:remote"}) {
		t.Fatal(out)
	}
}
