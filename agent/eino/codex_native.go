package einoengine

import (
	"context"
	"errors"

	"github.com/cloudwego/eino/components/model"
	"github.com/cloudwego/eino/compose"
	"github.com/cloudwego/eino/schema"
	"github.com/zdypro888/ihtml/agent"
)

// WithNativeCodexTools keeps sequential host tool requests on the same isolated
// App Server turn. Use only for stateless Deep turns with immediate tools.
// Managed sessions, approvals and deferred discovery use the default ADK loop.
func WithNativeCodexTools() Option {
	return func(e *Engine) { e.nativeCodex = true }
}

// Run the same Eino invocation guards inside the provider loop. In particular,
// never retry the entire model turn after a tool may have changed host state.
func (e *Engine) runNativeCodex(ctx context.Context, mode agent.TurnMode, base model.ToolCallingChatModel, req *agent.TurnRequest) (*agent.TurnResult, error) {
	if mode != agent.TurnModeDeep || !req.DisableSession || req.EngineSession != "" ||
		req.Tasks != nil || req.AllowTaskSuspend || req.WakeID != "" || req.WakeAdmitted ||
		req.RequireApproval || req.Resume != nil || len(req.Skills) != 0 || req.Experiences != nil {
		return nil, errors.New("native Codex tools require a stateless Deep turn without managed tasks or approvals")
	}
	var exposure agent.ToolExposure
	scope, err := e.turnToolScope(ctx, req, &exposure)
	if err != nil {
		return nil, err
	}
	infos := make([]*schema.ToolInfo, 0, len(req.Tools))
	for _, t := range req.Tools {
		if t.LoadMode != agent.ToolLoadImmediate || t.ApprovalRequired || t.Handler == nil {
			return nil, errors.New("native Codex requires immediate host tools without suspended approval")
		}
		info, err := (&einoTool{t: t}).Info(ctx)
		if err != nil {
			return nil, err
		}
		infos = append(infos, info)
	}
	scope.observe(infos)
	invoke := scope.guardInvokable(func(ctx context.Context, in *compose.ToolInput) (*compose.ToolOutput, error) {
		text, err := (&einoTool{t: scope.tools[in.Name]}).InvokableRun(ctx, in.Arguments)
		return &compose.ToolOutput{Result: text}, err
	})
	remaining := deepMaxIterations(e.maxTurns, req.MaxIterations)
	bound, err := WithCodexDispatcher(base, func(ctx context.Context, s agent.Step) (string, string, error) {
		if remaining <= 0 {
			return "", "", errors.New("native Codex tool call limit exceeded")
		}
		remaining--
		out, err := invoke(ctx, &compose.ToolInput{Name: s.ToolName, CallID: s.ToolCallID, Arguments: string(s.Args)})
		if err != nil {
			return "", "", err
		}
		return out.Result, "", nil
	})
	if err != nil {
		return nil, err
	}
	// Preserve the host transcript, incremental deltas and full receipts. Do
	// not turn a completed native call into another executable ADK proposal.
	m := bound.(*codexModel)
	req.Model = m.name
	req.MaxIterations = 0
	var steps []agent.Step
	req.OnEvent = func(s agent.Step) {
		s.Replayed = scope.replayed(s.ToolName, s.ToolCallID)
		steps = append(steps, s)
		if scope.onEvent != nil {
			scope.onEvent(s)
		}
	}
	result, err := m.run(ctx, req)
	if err != nil {
		return nil, err
	}
	exposure.ModelCalls = 1
	result.Steps, result.ToolExposure = steps, exposure
	return result, nil
}
