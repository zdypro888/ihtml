package mcp

import (
	"context"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/zdypro888/ihtml"
	"github.com/zdypro888/ihtml/uitools"
)

func TestScopedTools(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	h, err := ihtml.NewHandler(ihtml.NewMemoryStore())
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	for _, user := range []string{"first", "second"} {
		if err := h.PutItems(ctx, user, []ihtml.Item{{ID: "card", Type: ihtml.ItemHTML, Content: user + "-value"}}, "test", "test"); err != nil {
			t.Fatal(err)
		}
	}
	service, err := ihtml.ScopeService(h, "first")
	if err != nil {
		t.Fatal(err)
	}
	var count atomic.Int32
	for _, enabled := range []bool{false, true} {
		var propose Propose
		if enabled {
			propose = func(ctx context.Context, name string, draft uitools.Draft) error {
				if name != "ui_apply_items" || len(draft.Args) == 0 {
					t.Error("missing draft")
				}
				count.Add(1)
				return nil
			}
		}
		srv, err := NewServer(uitools.Runtime{Service: service, CheckItems: func([]ihtml.Item) error { return nil }}, propose)
		if err != nil {
			t.Fatal(err)
		}
		a, b := sdk.NewInMemoryTransports()
		session, err := srv.Connect(ctx, a, nil)
		if err != nil {
			t.Fatal(err)
		}
		defer session.Close()
		client, err := sdk.NewClient(&sdk.Implementation{Name: "test", Version: "1"}, nil).Connect(ctx, b, nil)
		if err != nil {
			t.Fatal(err)
		}
		defer client.Close()
		info := client.InitializeResult().ServerInfo
		if info == nil || info.Name != "ihtml" || info.Version != ihtml.UIVersion {
			t.Fatalf("unexpected MCP implementation: %+v", info)
		}
		list, err := client.ListTools(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		write := false
		for _, tool := range list.Tools {
			if tool.Name == "ui_apply_items" {
				write = true
			}
		}
		if write != enabled {
			t.Fatal("incorrect proposal policy")
		}
		read := func() {
			res, err := client.CallTool(ctx, &sdk.CallToolParams{Name: "ui_get_item", Arguments: map[string]any{"id": "card", "user": "second"}})
			if err != nil || res.IsError || !strings.Contains(res.Content[0].(*sdk.TextContent).Text, "first-value") {
				t.Fatal("wrong scope or unauthorized mutation", err)
			}
		}
		read()
		if enabled {
			res, err := client.CallTool(ctx, &sdk.CallToolParams{Name: "ui_apply_items", Arguments: map[string]any{"items": []ihtml.Item{{ID: "card", Type: ihtml.ItemHTML, Title: "Replace", Content: "changed"}}}})
			if err != nil || res.IsError || count.Load() != 1 || !strings.Contains(res.Content[0].(*sdk.TextContent).Text, "pending_confirmation") {
				t.Fatal("proposal unavailable", err)
			}
			read()
		}
	}
}
