// Package mcp exposes UI tools to external MCP clients. Each Server belongs
// to one trusted host scope. The client cannot choose another user.
package mcp

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/zdypro888/ihtml/internal/release"
	"github.com/zdypro888/ihtml/uitools"
)

// Propose delivers a prepared draft to the host's approval UI. The host owns
// authorization, signing, replay protection and applying accepted changes.
// No MCP method can approve a proposal or invoke Apply.
type Propose func(context.Context, string, uitools.Draft) error

func NewServer(rt uitools.Runtime, propose Propose) (*sdk.Server, error) {
	if rt.Service == nil {
		return nil, uitools.ErrInvalidRuntime
	}
	server := sdk.NewServer(&sdk.Implementation{Name: "ihtml", Version: release.Version}, nil)
	tools := uitools.ReadTools()
	if propose != nil {
		tools = append(tools, uitools.WriteTools()...)
	}
	for _, t := range tools {
		desc := t.Description
		if t.Write {
			desc = "仅提交提案，必须在宿主界面另行确认。" + desc
		}
		def := &sdk.Tool{Name: t.Name, Title: t.Label, Description: desc, InputSchema: t.Parameters, Annotations: &sdk.ToolAnnotations{ReadOnlyHint: !t.Write}}
		server.AddTool(def, func(ctx context.Context, req *sdk.CallToolRequest) (*sdk.CallToolResult, error) {
			args := req.Params.Arguments
			if len(args) == 0 {
				args = json.RawMessage("{}")
			}
			if len(args) > 256<<10 || !strings.HasPrefix(strings.TrimSpace(string(args)), "{") || !json.Valid(args) {
				return result("Invalid tool arguments.", true), nil
			}
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			if !t.Write {
				read, err := t.Read(ctx, &rt, args)
				if err != nil {
					return result("UI read unavailable.", true), nil
				}
				return result(read.ForModel, read.Failed), nil
			}
			draft, err := t.Prepare(ctx, &rt, args)
			if err != nil || draft.Risk == "blocked" || len(draft.Args) == 0 {
				return result("Proposal rejected.", true), nil
			}
			if err = propose(ctx, t.Name, draft); err != nil {
				if errors.Is(err, context.Canceled) {
					return nil, context.Canceled
				}
				return result("Proposal unavailable.", true), nil
			}
			return result(`{"status":"pending_confirmation","executed":false}`, false), nil
		})
	}
	return server, nil
}

func result(text string, failed bool) *sdk.CallToolResult {
	return &sdk.CallToolResult{IsError: failed, Content: []sdk.Content{&sdk.TextContent{Text: text}}}
}
