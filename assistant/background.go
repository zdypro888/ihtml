package assistant

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/zdypro888/ihtml"
	"github.com/zdypro888/ihtml/internal/nilcheck"
)

// BackgroundConfig 把已有会话执行器与连接分离；业务授权、持久化和通知仍由宿主回调负责。
// Key 必须由服务端认证身份、能力代次及对话号生成，禁止直接信任客户端 owner。
type BackgroundConfig struct {
	Backend        ihtml.ChatBackend
	Lifetime       context.Context
	Key            func(context.Context, *ihtml.ChatSessionContext) (string, error)
	Retain         func(context.Context, *ihtml.ChatSessionContext) (func(), error)
	Observe        func(context.Context, *ihtml.ChatSessionContext, ihtml.ChatStreamEvent)
	IdleTTL        time.Duration
	MaxSessions    int
	MaxReplayBytes int
	// RestoreSessions 由宿主从持久等待登记解析当前仍获准的会话，不接受模型提供的身份。
	RestoreSessions func(context.Context) ([]ihtml.ChatSessionContext, error)
	RestoreInterval time.Duration
}

type BackgroundBackend struct {
	cfg         BackgroundConfig
	ctx         context.Context
	cancel      context.CancelFunc
	mu          sync.Mutex
	sessions    map[string]*backgroundSession
	opening     map[string]chan struct{}
	starts      sync.WaitGroup
	closed      bool
	done        chan struct{}
	restoreDone chan struct{}
	closeOnce   sync.Once
	closeDone   chan struct{}
}

type backgroundSession struct {
	publishMu sync.Mutex
	hub       *BackgroundBackend
	key       string
	streamID  string
	ctx       context.Context
	cancel    context.CancelFunc
	source    ihtml.ChatSessionContext
	inner     ihtml.ChatSession
	release   func()
	mu        sync.Mutex
	clients   map[*backgroundAttachment]bool
	attaching int // protected by hub.mu so reservation never waits on replay
	replay    backgroundReplay
	active    map[string]bool
	stopping  map[string]bool
	touched   time.Time
	sequence  uint64
}

type backgroundAttachment struct {
	session *backgroundSession
	emit    func(ihtml.ChatStreamEvent) error
	mu      sync.Mutex
	closed  bool
}

// NewBackgroundBackend 只包装现有 Backend，不另起模型或工具执行器；断线只移除订阅。
func NewBackgroundBackend(cfg BackgroundConfig) (*BackgroundBackend, error) {
	if nilcheck.IsNil(cfg.Backend) || cfg.Lifetime == nil || cfg.Key == nil || cfg.Lifetime.Err() != nil {
		return nil, errors.New("assistant: background backend requires a live lifetime, backend and trusted key")
	}
	if cfg.IdleTTL == 0 {
		cfg.IdleTTL = 24 * time.Hour
	}
	if cfg.MaxSessions == 0 {
		cfg.MaxSessions = 256
	}
	if cfg.MaxReplayBytes == 0 {
		cfg.MaxReplayBytes = 2 << 20
	}
	if cfg.IdleTTL < time.Minute || cfg.MaxSessions < 1 || cfg.MaxReplayBytes < 1<<20 {
		return nil, errors.New("assistant: invalid background retention settings")
	}
	ctx, cancel := context.WithCancel(cfg.Lifetime)
	b := &BackgroundBackend{
		cfg: cfg, ctx: ctx, cancel: cancel, sessions: make(map[string]*backgroundSession),
		opening: make(map[string]chan struct{}), done: make(chan struct{}), closeDone: make(chan struct{}),
	}
	go b.sweep()
	if cfg.RestoreSessions != nil {
		b.restoreDone = make(chan struct{})
		go b.restoreSessions()
	}
	return b, nil
}

func (b *BackgroundBackend) Models(ctx context.Context) (ihtml.ChatModels, error) {
	lister, ok := b.cfg.Backend.(ihtml.ModelLister)
	if !ok {
		return ihtml.ChatModels{}, errors.New("assistant: background backend requires model capabilities")
	}
	models, err := lister.Models(ctx)
	models.BackgroundExecution = true
	models.ConfirmationScope = "session"
	return models, err
}

func (b *BackgroundBackend) NewSession(ctx context.Context, sc *ihtml.ChatSessionContext) (ihtml.ChatSession, error) {
	if ctx == nil || ctx.Err() != nil || sc == nil || sc.Emit == nil {
		return nil, errors.New("assistant: live authenticated attachment required")
	}
	e, err := b.acquire(ctx, sc)
	if err != nil {
		return nil, err
	}
	defer e.unpin()
	return e.attach(ctx, sc.Emit)
}

// acquire pins one trusted conversation until its caller has finished
// attaching. Host I/O for a cold conversation never holds the hub lock.
// Only callers with the same server-derived key wait for that constructor.
func (b *BackgroundBackend) acquire(ctx context.Context, sc *ihtml.ChatSessionContext) (*backgroundSession, error) {
	key, err := b.cfg.Key(ctx, sc)
	if err != nil || strings.TrimSpace(key) == "" || len(key) > 1024 {
		return nil, ihtml.ErrAccessDenied
	}
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		b.mu.Lock()
		if b.closed || b.ctx.Err() != nil {
			b.mu.Unlock()
			return nil, ErrSessionRunnerClosed
		}
		if e := b.sessions[key]; e != nil {
			e.attaching++
			b.mu.Unlock()
			return e, nil
		}
		if ready := b.opening[key]; ready != nil {
			b.mu.Unlock()
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-b.ctx.Done():
				return nil, ErrSessionRunnerClosed
			case <-ready:
				continue
			}
		}
		if len(b.sessions)+len(b.opening) >= b.cfg.MaxSessions {
			b.mu.Unlock()
			return nil, errors.New("assistant: background session capacity reached")
		}
		ready := make(chan struct{})
		b.opening[key] = ready
		b.starts.Add(1)
		b.mu.Unlock()

		defer b.starts.Done()
		e, err := b.openSession(ctx, sc, key)
		b.mu.Lock()
		delete(b.opening, key)
		close(ready)
		if err != nil {
			b.mu.Unlock()
			return nil, err
		}
		if b.closed || b.ctx.Err() != nil {
			b.mu.Unlock()
			e.close()
			return nil, ErrSessionRunnerClosed
		}
		b.sessions[key] = e
		b.mu.Unlock()
		return e, nil
	}
}

func (b *BackgroundBackend) openSession(ctx context.Context, sc *ihtml.ChatSessionContext, key string) (session *backgroundSession, err error) {
	// Failed host callbacks must also release their slot and wake waiters.
	defer func() {
		if recover() != nil {
			session, err = nil, errors.New("assistant: failed to initialize background session")
		}
	}()
	var release func()
	if b.cfg.Retain != nil {
		retainCtx, cancel := context.WithCancel(ctx)
		stop := context.AfterFunc(b.ctx, cancel)
		defer stop()
		defer cancel()
		release, err = b.cfg.Retain(retainCtx, sc)
		if err != nil {
			return nil, err
		}
	}
	// Keep the host's identity values, but follow the service lifetime, not
	// an individual HTTP connection. Restored sessions carry them on Request.
	values := ctx
	if sc.Request != nil {
		values = sc.Request.Context()
	}
	root, cancel := context.WithCancel(context.WithoutCancel(values))
	stop := context.AfterFunc(b.ctx, cancel)
	opened := false
	defer func() {
		if !opened {
			stop()
			cancel()
			if release != nil {
				release()
			}
		}
	}()
	if b.ctx.Err() != nil {
		return nil, ErrSessionRunnerClosed
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	source := *sc
	if sc.Request != nil {
		source.Request = sc.Request.Clone(root)
	} else {
		source.Request = (&http.Request{}).WithContext(root)
	}
	var stream [16]byte
	if _, err := rand.Read(stream[:]); err != nil {
		return nil, errors.New("assistant: background stream unavailable")
	}
	e := &backgroundSession{
		hub: b, key: key, streamID: hex.EncodeToString(stream[:]), ctx: root,
		cancel: func() { stop(); cancel() }, source: source, release: release,
		clients: make(map[*backgroundAttachment]bool), attaching: 1,
		replay: backgroundReplay{limit: b.cfg.MaxReplayBytes},
		active: make(map[string]bool), stopping: make(map[string]bool), touched: time.Now(),
	}
	source.Emit = e.publish
	e.source.Emit = e.publish
	inner, err := b.cfg.Backend.NewSession(root, &source)
	if err != nil {
		return nil, err
	}
	if nilcheck.IsNil(inner) {
		return nil, errors.New("assistant: background backend returned an empty session")
	}
	e.inner = inner
	opened = true
	return e, nil
}

func (e *backgroundSession) unpin() {
	e.mu.Lock()
	e.touched = time.Now()
	e.mu.Unlock()

	e.hub.mu.Lock()
	e.attaching--
	e.hub.mu.Unlock()
}

func (e *backgroundSession) attach(ctx context.Context, emit func(ihtml.ChatStreamEvent) error) (ihtml.ChatSession, error) {
	// No live event may overtake its own replay or authoritative snapshot.
	// The client becomes visible to publish only after successful delivery.
	e.publishMu.Lock()
	defer e.publishMu.Unlock()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if err := e.ctx.Err(); err != nil {
		return nil, err
	}
	client := &backgroundAttachment{session: e, emit: emit}
	deliver := func(event ihtml.ChatStreamEvent) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := e.ctx.Err(); err != nil {
			return err
		}
		return client.deliver(event)
	}
	e.mu.Lock()
	replay, err := e.replay.events()
	e.mu.Unlock()
	if err != nil {
		return nil, err
	}
	if err := deliverReplay(replay, deliver); err != nil {
		return nil, err
	}
	if provider, ok := e.inner.(ihtml.ChatSessionStateProvider); ok {
		snapshotCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
		defer cancel()
		// A failed state read neither invents a completion nor hides history.
		if states, err := provider.SnapshotEvents(snapshotCtx); err == nil {
			for _, state := range states {
				e.mu.Lock()
				e.sequence++
				state.BackgroundSession, state.BackgroundSeq = e.streamID, e.sequence
				e.mu.Unlock()
				state.BackgroundReplay = false
				if err := deliver(state); err != nil {
					return nil, err
				}
			}
		}
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if err := e.ctx.Err(); err != nil {
		return nil, err
	}
	e.mu.Lock()
	e.clients[client] = true
	e.mu.Unlock()
	return client, nil
}

// A failed transport must not cancel a model turn or strand other clients.
func (c *backgroundAttachment) deliver(event ihtml.ChatStreamEvent) (err error) {
	defer func() {
		if recover() != nil {
			err = errors.New("assistant: background delivery failed")
		}
	}()
	return c.emit(event)
}

func (e *backgroundSession) publish(event ihtml.ChatStreamEvent) error {
	// 观察者可能持久化；序号、回放与实时投递必须同序，不能被另一条流事件超越。
	e.publishMu.Lock()
	defer e.publishMu.Unlock()
	e.mu.Lock()
	if event.Type == ihtml.ChatStreamTurnError && e.stopping[event.RunID] {
		event.FinishReason = "cancelled"
	}
	event.BackgroundSession = e.streamID
	event.BackgroundSeq = e.sequence + 1
	if err := e.replay.record(event, e.active); err != nil {
		e.mu.Unlock()
		return err
	}
	e.sequence++
	e.touched = time.Now()
	switch event.Type {
	case ihtml.ChatStreamTurnStart:
		e.active[event.RunID] = true
	case ihtml.ChatStreamAssistantDone, ihtml.ChatStreamTurnError, ihtml.ChatStreamTurnPaused:
		delete(e.active, event.RunID)
		delete(e.stopping, event.RunID)
	}
	clients := make([]*backgroundAttachment, 0, len(e.clients))
	for c := range e.clients {
		clients = append(clients, c)
	}
	e.mu.Unlock()
	if e.hub.cfg.Observe != nil {
		func() { defer func() { _ = recover() }(); e.hub.cfg.Observe(e.ctx, &e.source, event) }()
	}
	for _, client := range clients {
		client.mu.Lock()
		if !client.closed {
			if client.deliver(event) != nil {
				client.closed = true
			}
		}
		closed := client.closed
		client.mu.Unlock()
		if closed {
			client.Close()
		}
	}
	return nil // 单个连接的投递失败不能取消后台模型轮次。
}

func (c *backgroundAttachment) HandleEvent(ctx context.Context, event *ihtml.ChatClientEvent) {
	if ctx == nil || ctx.Err() != nil {
		return
	}
	c.mu.Lock()
	closed := c.closed
	c.mu.Unlock()
	if closed {
		return
	}
	if event != nil && event.Type == ihtml.ChatClientUserMessage && len(event.Messages) > 0 {
		last := event.Messages[len(event.Messages)-1]
		if last.Role == "user" && len(last.Content) <= 65536 {
			c.session.mu.Lock()
			c.session.sequence++
			echo := ihtml.ChatStreamEvent{Type: "background_user_message", Message: last.Content, BackgroundSession: c.session.streamID, BackgroundSeq: c.session.sequence}
			// This echo contains only strings and a sequence. It shares the same
			// eviction budget even when the backend never produces a reply.
			_ = c.session.replay.record(echo, c.session.active)
			c.session.mu.Unlock()
		}
	}
	c.session.mu.Lock()
	c.session.touched = time.Now()
	c.session.mu.Unlock()
	if event != nil && event.Type == ihtml.ChatClientCancel {
		c.session.mu.Lock()
		for id := range c.session.active {
			c.session.stopping[id] = true
		}
		c.session.mu.Unlock()
	}
	c.session.inner.HandleEvent(c.session.ctx, event)
}

func (c *backgroundAttachment) Close() {
	c.mu.Lock()
	c.closed = true
	c.mu.Unlock()
	c.session.mu.Lock()
	delete(c.session.clients, c)
	c.session.touched = time.Now()
	c.session.mu.Unlock()
}

func (b *BackgroundBackend) sweep() {
	defer close(b.done)
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-b.ctx.Done():
			return
		case now := <-ticker.C:
			for _, e := range b.retireIdle(now) {
				e.close()
			}
		}
	}
}

// A busy session can wait for the next sweep. Never wait on a session
// mutex or invoke host callbacks while holding the registry lock.
func (b *BackgroundBackend) retireIdle(now time.Time) []*backgroundSession {
	b.mu.Lock()
	defer b.mu.Unlock()
	var retired []*backgroundSession
	for key, e := range b.sessions {
		if e.attaching != 0 || !e.mu.TryLock() {
			continue
		}
		idle := len(e.active) == 0 && len(e.clients) == 0 && now.Sub(e.touched) > b.cfg.IdleTTL
		e.mu.Unlock()
		if idle {
			delete(b.sessions, key)
			retired = append(retired, e)
		}
	}
	return retired
}

func (e *backgroundSession) close() {
	e.cancel()
	e.inner.Close()
	if e.release != nil {
		e.release()
	}
}

// Close 是宿主服务退出，才取消所有后台会话并等待已有执行器真实收尾。
func (b *BackgroundBackend) Close() {
	_ = b.Shutdown(context.Background())
}

// Shutdown 一次性取消全部后台会话，有界等待真实收尾；一个不合作会话不能延迟其他会话收到取消。
func (b *BackgroundBackend) Shutdown(ctx context.Context) error {
	b.closeOnce.Do(func() {
		b.cancel()
		b.mu.Lock()
		b.closed = true
		entries := b.sessions
		b.sessions = map[string]*backgroundSession{}
		b.mu.Unlock()
		for _, e := range entries {
			e.cancel()
		}
		go func() {
			var wg sync.WaitGroup
			for _, e := range entries {
				wg.Go(e.close)
			}
			wg.Wait()
			b.starts.Wait()
			<-b.done
			if b.restoreDone != nil {
				<-b.restoreDone
			}
			close(b.closeDone)
		}()
	})
	select {
	case <-b.closeDone:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// 恢复仅重新接入可信会话与事件消费器；不重建原工具调用或自动批准写入。
func (b *BackgroundBackend) restoreSessions() {
	defer close(b.restoreDone)
	interval := b.cfg.RestoreInterval
	if interval <= 0 {
		interval = 5 * time.Second
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		ctx, stop := context.WithTimeout(b.ctx, 10*time.Second)
		rows, err := b.cfg.RestoreSessions(ctx)
		if err == nil {
			for _, sc := range rows {
				if ctx.Err() != nil {
					break
				}
				if sc.Emit == nil {
					// Restore a consumer, not a viewer. Replaying a whole
					// conversation on every poll has no recipient here.
					sc.Emit = func(ihtml.ChatStreamEvent) error { return nil }
					if e, err := b.acquire(ctx, &sc); err == nil {
						e.unpin()
					}
				} else if attachment, err := b.NewSession(ctx, &sc); err == nil {
					attachment.Close()
				}
			}
		}
		stop()
		select {
		case <-b.ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
