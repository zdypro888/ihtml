package chat

import (
	"container/list"
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/cloudwego/eino/adk"
	"github.com/cloudwego/eino/schema"
)

const (
	defaultHistorySessions = 128
	defaultHistoryEvents   = 256
	defaultHistoryBytes    = int64(2 << 20)
	defaultHistoryTTL      = 12 * time.Hour
)

var errHistoryEventTooLarge = errors.New("chat: session history event exceeds the per-session byte limit")

type historyLimits struct {
	maxSessions int
	maxEvents   int
	maxBytes    int64
	idleTTL     time.Duration
}

func historyLimitsFromConfig(cfg Config) historyLimits {
	limits := historyLimits{
		maxSessions: cfg.MaxHistorySessions,
		maxEvents:   cfg.MaxHistoryEvents,
		maxBytes:    cfg.MaxHistoryBytes,
		idleTTL:     cfg.HistoryTTL,
	}
	if limits.maxSessions == 0 {
		limits.maxSessions = defaultHistorySessions
	} else if limits.maxSessions < 0 {
		limits.maxSessions = 0
	}
	if limits.maxEvents == 0 {
		limits.maxEvents = defaultHistoryEvents
	} else if limits.maxEvents < 0 {
		limits.maxEvents = 0
	}
	if limits.maxBytes == 0 {
		limits.maxBytes = defaultHistoryBytes
	} else if limits.maxBytes < 0 {
		limits.maxBytes = 0
	}
	if limits.idleTTL == 0 {
		limits.idleTTL = defaultHistoryTTL
	} else if limits.idleTTL < 0 {
		limits.idleTTL = 0
	}
	return limits
}

// boundedSessionStore 是默认的 ADK 会话历史实现。它按会话数、每会话事件数、
// 每会话序列化字节数和空闲时间淘汰，避免攻击者持续制造 csid 占满内存。
// 活跃 WebSocket 会话会被 pin，关闭后才参与整会话 LRU/TTL 淘汰；单会话内部的
// 事件/字节上限始终生效。
type boundedSessionStore struct {
	mu         sync.Mutex
	limits     historyLimits
	serializer schema.Serializer
	sessions   map[string]*historyEntry
	lru        *list.List // front = 最近使用；元素值为 sessionID
	now        func() time.Time
}

type historyEntry struct {
	events     []historyRecord
	offset     int // logical index of events[0], advanced on eviction
	eventIDIdx map[string]int
	bytes      int64
	active     int
	lastUsed   time.Time
	elem       *list.Element
}

type historyRecord struct {
	id   string
	kind adk.SessionEventKind
	data []byte
}

func newBoundedSessionStore(limits historyLimits) *boundedSessionStore {
	return &boundedSessionStore{
		limits:     limits,
		serializer: &schema.HumanReadableSerializer{},
		sessions:   make(map[string]*historyEntry),
		lru:        list.New(),
		now:        time.Now,
	}
}

func (s *boundedSessionStore) acquire(sessionID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.pruneSessionsLocked(now)
	entry := s.getOrCreateLocked(sessionID, now)
	entry.active++
	s.touchLocked(entry, now)
	s.pruneSessionsLocked(now)
}

func (s *boundedSessionStore) release(sessionID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	if entry := s.sessions[sessionID]; entry != nil {
		if entry.active > 0 {
			entry.active--
		}
		s.touchLocked(entry, now)
	}
	s.pruneSessionsLocked(now)
}

func (s *boundedSessionStore) AppendEvents(ctx context.Context, sessionID string, events []*adk.SessionEvent[*schema.Message]) error {
	if len(events) == 0 {
		return nil
	}
	// Serialization can be expensive and does not need the shared LRU lock.
	// A rejected batch must neither create a session nor change its recency.
	seen := make(map[string]struct{}, len(events))
	pending := make([]historyRecord, 0, len(events))
	for _, event := range events {
		if err := ctx.Err(); err != nil {
			return err
		}
		if event == nil || event.EventID == "" {
			return adk.ErrInvalidEventID
		}
		if _, dup := seen[event.EventID]; dup {
			return adk.ErrDuplicateEventID
		}
		seen[event.EventID] = struct{}{}
		envelope := *event
		if err := adk.NormalizeSessionEventKind(&envelope); err != nil {
			return err
		}
		data, err := s.serializer.Marshal(&envelope)
		if err != nil {
			return err
		}
		if s.limits.maxBytes > 0 && int64(len(data)) > s.limits.maxBytes {
			return errHistoryEventTooLarge
		}
		pending = append(pending, historyRecord{id: envelope.EventID, kind: envelope.Kind, data: data})
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	now := s.now()
	s.pruneSessionsLocked(now)
	entry := s.getOrCreateLocked(sessionID, now)
	// Check the entire batch against the same snapshot before dropping any IDs.
	for _, record := range pending {
		if _, dup := entry.eventIDIdx[record.id]; dup {
			return adk.ErrDuplicateEventID
		}
	}
	for _, record := range pending {
		entry.eventIDIdx[record.id] = entry.offset + len(entry.events)
		entry.events = append(entry.events, record)
		entry.bytes += int64(len(record.data))
		s.pruneEventsLocked(entry)
	}
	s.touchLocked(entry, now)
	s.pruneSessionsLocked(now)
	return nil
}

func (s *boundedSessionStore) LoadEvents(ctx context.Context, sessionID string, req *adk.LoadSessionEventsRequest) (*adk.LoadSessionEventsResult[*schema.Message], error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if req == nil {
		req = &adk.LoadSessionEventsRequest{}
	}
	records, next, err := s.historyPage(sessionID, req)
	if err != nil {
		return nil, err
	}
	result := &adk.LoadSessionEventsResult[*schema.Message]{Events: make([]*adk.SessionEvent[*schema.Message], 0, len(records)), Next: next}
	for _, record := range records {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		var event adk.SessionEvent[*schema.Message]
		if err := s.serializer.Unmarshal(record.data, &event); err != nil {
			return nil, err
		}
		if err := adk.NormalizeSessionEventKind(&event); err != nil {
			return nil, err
		}
		if event.EventID != record.id || event.Kind != record.kind {
			return nil, fmt.Errorf("chat: session event index mismatch for %q", record.id)
		}
		result.Events = append(result.Events, &event)
	}
	return result, nil
}

// Copy just the requested record headers under the lock. The serialized bytes
// are immutable, so a concurrent eviction cannot change an in-flight page.
func (s *boundedSessionStore) historyPage(sessionID string, req *adk.LoadSessionEventsRequest) ([]historyRecord, string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.pruneSessionsLocked(now)
	entry := s.sessions[sessionID]
	if entry == nil {
		if req.After != "" {
			return nil, "", adk.ErrEventIDOutOfRange
		}
		return nil, "", nil
	}
	start, step := 0, 1
	if req.Reverse {
		start, step = len(entry.events)-1, -1
	}
	if req.After != "" {
		pos, ok := entry.eventIDIdx[req.After]
		if !ok {
			return nil, "", adk.ErrEventIDOutOfRange
		}
		start = pos - entry.offset + step
	}
	s.touchLocked(entry, now)
	kinds := historyKindSet(req.Kinds)
	var page []historyRecord
	for i := start; i >= 0 && i < len(entry.events); i += step {
		record := entry.events[i]
		if kinds != nil {
			if _, ok := kinds[record.kind]; !ok {
				continue
			}
		}
		if req.Limit > 0 && len(page) == req.Limit {
			return page, page[len(page)-1].id, nil
		}
		page = append(page, record)
	}
	return page, "", nil
}

func (s *boundedSessionStore) getOrCreateLocked(sessionID string, now time.Time) *historyEntry {
	if entry := s.sessions[sessionID]; entry != nil {
		return entry
	}
	elem := s.lru.PushFront(sessionID)
	entry := &historyEntry{
		eventIDIdx: make(map[string]int),
		lastUsed:   now,
		elem:       elem,
	}
	s.sessions[sessionID] = entry
	return entry
}

func (s *boundedSessionStore) touchLocked(entry *historyEntry, now time.Time) {
	entry.lastUsed = now
	s.lru.MoveToFront(entry.elem)
}

func (s *boundedSessionStore) pruneEventsLocked(entry *historyEntry) {
	for (s.limits.maxEvents > 0 && len(entry.events) > s.limits.maxEvents) ||
		(s.limits.maxBytes > 0 && entry.bytes > s.limits.maxBytes) {
		first := &entry.events[0]
		entry.bytes -= int64(len(first.data))
		delete(entry.eventIDIdx, first.id)
		*first = historyRecord{}
		entry.events = entry.events[1:]
		entry.offset++
	}
}

func (s *boundedSessionStore) pruneSessionsLocked(now time.Time) {
	if s.limits.idleTTL > 0 {
		for elem := s.lru.Back(); elem != nil; {
			prev := elem.Prev()
			entry := s.sessions[elem.Value.(string)]
			if now.Sub(entry.lastUsed) < s.limits.idleTTL {
				break // all remaining entries were touched more recently
			}
			if entry.active == 0 {
				s.removeEntryLocked(elem)
			}
			elem = prev
		}
	}
	for s.limits.maxSessions > 0 && len(s.sessions) > s.limits.maxSessions {
		var victim *list.Element
		for elem := s.lru.Back(); elem != nil; elem = elem.Prev() {
			if entry := s.sessions[elem.Value.(string)]; entry != nil && entry.active == 0 {
				victim = elem
				break
			}
		}
		if victim == nil { // 全部会话仍活跃，关闭时会再次收敛到上限。
			break
		}
		s.removeEntryLocked(victim)
	}
}

func (s *boundedSessionStore) removeEntryLocked(elem *list.Element) {
	delete(s.sessions, elem.Value.(string))
	s.lru.Remove(elem)
}

func historyKindSet(kinds []adk.SessionEventKind) map[adk.SessionEventKind]struct{} {
	if len(kinds) == 0 {
		return nil
	}
	out := make(map[adk.SessionEventKind]struct{}, len(kinds))
	for _, kind := range kinds {
		out[kind] = struct{}{}
	}
	return out
}
