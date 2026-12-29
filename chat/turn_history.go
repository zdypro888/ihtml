package chat

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	"github.com/cloudwego/eino/adk"
	"github.com/cloudwego/eino/schema"
	"github.com/zdypro888/ihtml/modelcap"
)

// A connection has one owner and one turn loop, even when the client or
// trusted runtime provider changes models. Only provider-private ADK events
// are partitioned. The UI transcript and business user stay with the host.
func historyModelScope(cfg Config) string {
	provider := strings.TrimSpace(cfg.Provider)
	name := strings.TrimSpace(cfg.Model)
	api := ""
	if provider == ProviderOpenAI {
		api = modelcap.OpenAI(name).API(cfg.OpenAIAPI)
	}
	raw, _ := json.Marshal([]string{provider, strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/"), name, api})
	return string(raw)
}

func (s *session) pinnedHistoryID() string {
	if s.historyPin == "" {
		return s.sessionID
	}
	return s.historyPin
}

type turnHistoryKey struct{}

func (s *session) historyContext(ctx context.Context, cfg Config) context.Context {
	id := s.sessionID
	if s.backend != nil {
		if scope := historyModelScope(cfg); scope != historyModelScope(s.backend.cfg) {
			id = secureSessionIDScoped("model", s.sessionID, scope)
		}
		// GenInput runs after the previous turn is drained. Keep one pin per
		// connection even with MaxHistorySessions=1 and a long list of models.
		if h := s.backend.history; h != nil && id != s.pinnedHistoryID() {
			h.acquire(id)
			h.release(s.pinnedHistoryID())
			s.historyPin = id
		}
	}
	return context.WithValue(ctx, turnHistoryKey{}, id)
}

// Do not let an append from a canceled turn follow a mutable "current model".
type turnHistoryStore struct {
	base adk.SessionEventStore[*schema.Message]
}

var errMissingTurnScope = errors.New("chat: missing model history scope")

func (s turnHistoryStore) LoadEvents(ctx context.Context, _ string, req *adk.LoadSessionEventsRequest) (*adk.LoadSessionEventsResult[*schema.Message], error) {
	id, ok := ctx.Value(turnHistoryKey{}).(string)
	if !ok {
		return nil, errMissingTurnScope
	}
	return s.base.LoadEvents(ctx, id, req)
}
func (s turnHistoryStore) AppendEvents(ctx context.Context, _ string, events []*adk.SessionEvent[*schema.Message]) error {
	id, ok := ctx.Value(turnHistoryKey{}).(string)
	if !ok {
		return errMissingTurnScope
	}
	return s.base.AppendEvents(ctx, id, events)
}
