package assistant

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/zdypro888/ihtml"
	"github.com/zdypro888/ihtml/internal/jsonsize"
)

// backgroundReplay is owned by one backgroundSession, under its mutex.
// Only retain immutable frame metadata and prefixes. In particular, never
// serialize the growing answer on each token, or expose stored cards to a
// transport that can mutate them.
type backgroundReplay struct {
	frames []replayFrame
	bytes  int
	limit  int
	drafts map[string]*replayDraft
}

type replayFrame struct {
	meta     []byte
	size     int
	answer   string
	runID    string
	seq      uint64
	snapshot bool
}

type replayDraft struct {
	text    strings.Builder
	format  string
	escaped int // size of the JSON string contents, excluding quotes
	seq     uint64
}

// An upstream callback can supply a custom JSON marshaler in a tool payload.
// A failure must not strand a locked session or corrupt the previous prefix.
func replayMetadata(event *ihtml.ChatStreamEvent) (meta []byte, err error) {
	defer func() {
		if recover() != nil {
			err = errors.New("assistant: failed to encode background event")
		}
	}()
	return json.Marshal(event)
}

func (r *backgroundReplay) record(event ihtml.ChatStreamEvent, active map[string]bool) error {
	// Read fresh capability state after replay. A request to inspect the
	// current browser belongs only to the connection that received it.
	if event.Type == ihtml.ChatStreamTaskScopeStatus || event.Type == ihtml.ChatStreamInspectRequest {
		return nil
	}
	id := event.RunID
	delta := event.Delta
	replace := event.Type == ihtml.ChatStreamAssistantSnapshot
	snapshot := replace || event.Type == ihtml.ChatStreamAssistantDelta
	if snapshot {
		// A reconnect replaces the rendered stream. Keep its first explicit
		// format even when subsequent deltas omit it or change their mind.
		if prior := r.drafts[id]; !replace && prior != nil && prior.format != "" {
			event.ContentFormat = prior.format
		}
		event.Type = ihtml.ChatStreamAssistantSnapshot
		event.Delta = ""
	}
	event.BackgroundReplay = true
	event.ReplayCompletions = nil // Transport-specific, recomputed at attachment.
	meta, err := replayMetadata(&event)
	if err != nil {
		return err
	}
	frame := replayFrame{meta: meta, size: len(meta), snapshot: snapshot, runID: id, seq: event.BackgroundSeq}
	switch event.Type {
	case ihtml.ChatStreamTurnStart, ihtml.ChatStreamAssistantDone, ihtml.ChatStreamTurnError, ihtml.ChatStreamTurnPaused:
		delete(r.drafts, id)
	case ihtml.ChatStreamAssistantReset:
		delete(r.drafts, id)
		if format := explicitFormat(event.ContentFormat); active[id] && format != "" {
			if r.drafts == nil {
				r.drafts = make(map[string]*replayDraft)
			}
			r.drafts[id] = &replayDraft{format: format}
		}
	case ihtml.ChatStreamAssistantSnapshot:
		if r.drafts == nil {
			r.drafts = make(map[string]*replayDraft)
		}
		draft, found := r.drafts[id]
		if !found || replace {
			draft = &replayDraft{}
			r.drafts[id] = draft
		}
		if draft == nil { // the prefix was evicted; a suffix is not a snapshot
			return nil
		}
		if format := explicitFormat(event.ContentFormat); format != "" {
			draft.format = format
		}
		// Omit the previous snapshot only if no intervening event needs that
		// intermediate view. The builder never mutates a published prefix.
		if n := len(r.frames); n > 0 && r.frames[n-1].snapshot && r.frames[n-1].runID == id {
			r.bytes -= r.frames[n-1].size
			r.frames[n-1] = replayFrame{}
			r.frames = r.frames[:n-1]
		}
		// Match the WebSocket JSON budget without encoding the entire prefix.
		// Normalize malformed fragments separately, as a JSON round trip does.
		limit := min(r.limit, ihtml.MaxChatOutboundFrameBytes-jsonsize.ChatEnvelopeBytes)
		if frame.size > limit || len(delta) > limit-frame.size {
			r.forget(id, active)
			return nil
		}
		if !utf8.ValidString(delta) {
			delta = string([]rune(delta))
		}
		if delta != "" || draft.escaped != 0 {
			frame.size += len(`,"delta":""`) + draft.escaped
			quoted, ok := jsonsize.String(delta, int64(limit-frame.size)+2)
			if !ok {
				r.forget(id, active)
				return nil
			}
			draft.escaped += int(quoted) - 2
			frame.size += int(quoted) - 2
		}
		draft.text.WriteString(delta)
		draft.seq = frame.seq
		frame.answer = draft.text.String()
	}
	if frame.size > min(r.limit, ihtml.MaxChatOutboundFrameBytes) {
		return nil
	}
	r.frames = append(r.frames, frame)
	r.bytes += frame.size
	for r.bytes > r.limit {
		old := r.frames[0]
		r.bytes -= old.size
		r.frames[0] = replayFrame{}
		r.frames = r.frames[1:]
		if current := r.drafts[old.runID]; old.snapshot && current != nil && current.seq == old.seq {
			r.forget(old.runID, active)
		}
	}
	return nil
}

// Match the renderer: unknown explicit formats lock the stream to text.
func explicitFormat(format string) string {
	switch strings.ToLower(strings.TrimSpace(format)) {
	case "", "auto":
		return ""
	case ihtml.ChatContentFormatHTML:
		return ihtml.ChatContentFormatHTML
	case ihtml.ChatContentFormatMarkdown:
		return ihtml.ChatContentFormatMarkdown
	default:
		return ihtml.ChatContentFormatText
	}
}

func (r *backgroundReplay) forget(id string, active map[string]bool) {
	if active[id] {
		r.drafts[id] = nil
	} else {
		delete(r.drafts, id)
	}
}

func (r *backgroundReplay) events() ([]ihtml.ChatStreamEvent, error) {
	events := make([]ihtml.ChatStreamEvent, len(r.frames))
	for i, frame := range r.frames {
		// Avoid lossy float64 conversions in arbitrary tool/query fields.
		decoder := json.NewDecoder(bytes.NewReader(frame.meta))
		decoder.UseNumber()
		if err := decoder.Decode(&events[i]); err != nil {
			return nil, err
		}
		if frame.snapshot {
			events[i].Delta = frame.answer
		}
	}
	return events, nil
}

// A bounded window can start in the middle of one or more runs. Introduce
// each run at its first surviving event, never before an unrelated message.
func deliverReplay(events []ihtml.ChatStreamEvent, deliver func(ihtml.ChatStreamEvent) error) error {
	var completions []ihtml.ChatReplayCompletion
	for i := range events {
		event := &events[i]
		if event.Type == ihtml.ChatStreamAssistantDone || event.Type == ihtml.ChatStreamTurnError {
			completions = append(completions, ihtml.ChatReplayCompletion{RunID: event.RunID, FlowID: event.FlowID, Sequence: event.BackgroundSeq})
		}
	}
	send := func(event ihtml.ChatStreamEvent) error {
		event.BackgroundReplay = true
		if len(completions) > 0 {
			// Completion boundaries are a first-frame hint, not a reason to
			// exceed the wire ceiling when replaying many tiny turns.
			event.ReplayCompletions = fittingCompletions(event, completions)
			completions = nil
		}
		return deliver(event)
	}
	seen := make(map[string]bool)
	for _, event := range events {
		switch event.Type {
		case ihtml.ChatStreamTaskProgress, ihtml.ChatStreamTaskComplete, ihtml.ChatStreamCancelToolResult:
			// Session-level notifications never open an assistant turn.
		default:
			if event.RunID != "" && !seen[event.RunID] {
				seen[event.RunID] = true
				if event.Type != ihtml.ChatStreamTurnStart {
					start := ihtml.ChatStreamEvent{Type: ihtml.ChatStreamTurnStart, RunID: event.RunID,
						FlowID: event.FlowID, BackgroundSession: event.BackgroundSession}
					if err := send(start); err != nil {
						return err
					}
				}
			}
		}
		if err := send(event); err != nil {
			return err
		}
	}
	return nil
}

func fittingCompletions(first ihtml.ChatStreamEvent, all []ihtml.ChatReplayCompletion) []ihtml.ChatReplayCompletion {
	base, err := json.Marshal(&first)
	if err != nil {
		return nil
	}
	room := ihtml.MaxChatOutboundFrameBytes - len(base) - len(`,"replay_completions":[]`)
	for i := len(all) - 1; i >= 0; i-- {
		entry, _ := json.Marshal(&all[i])
		if i < len(all)-1 {
			room-- // comma
		}
		room -= len(entry)
		if room < 0 {
			return all[i+1:]
		}
	}
	return all
}
