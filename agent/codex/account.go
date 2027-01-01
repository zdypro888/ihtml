package codex

import (
	"context"
	"errors"
	"time"

	"github.com/gorilla/websocket"
	"github.com/zdypro888/ihtml/internal/release"
)

var (
	ErrLogin     = errors.New("codex: ChatGPT login required")
	ErrIsolation = errors.New("codex: isolated OpenAI thread required")
)

func initialize(c *websocket.Conn) error {
	if err := call(c, 1, "initialize", object{"clientInfo": object{"name": "ihtml", "version": release.Version}, "capabilities": object{"experimentalApi": true}}, nil); err != nil {
		return err
	}
	if err := c.WriteJSON(object{"method": "initialized"}); err != nil {
		return err
	}
	var auth struct{ Account struct{ Type string } }
	if err := call(c, 2, "account/read", object{"refreshToken": false}, &auth); err != nil {
		return err
	}
	if auth.Account.Type != "chatgpt" {
		return ErrLogin
	}
	return nil
}

// Check verifies the daemon's current ChatGPT login and isolated tool
// policy without sending a turn or inspecting the user's stored threads.
// It never signs in, changes permissions, or falls back to API billing.
func (e Engine) Check(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	c, err := e.connect(ctx)
	if err != nil {
		return err
	}
	defer c.Close()
	stop := context.AfterFunc(ctx, func() { c.Close() })
	defer stop()
	if err := initialize(c); err != nil {
		return err
	}
	_, err = isolatedThread(c, "", "Check isolation only.", []object{})
	return err
}

// Catalog contains visible models and, when requested and available, quota
// windows. The daemon account and billing details never leave this package.
type Catalog struct {
	Models  []string
	Default string
	Quota   []Window
}

// Models returns the signed-in account's visible model identifiers and default.
// Never expose the daemon account object or identity to browsers.
func (e Engine) Models(ctx context.Context) ([]string, string, error) {
	catalog, err := e.Discover(ctx, false)
	return catalog.Models, catalog.Default, err
}

// Discover reuses one authenticated connection for the catalog and optional
// quota lookup. Unavailable quota never makes a valid model list unusable.
func (e Engine) Discover(ctx context.Context, includeQuota bool) (Catalog, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	c, err := e.connect(ctx)
	if err != nil {
		return Catalog{}, err
	}
	defer c.Close()
	stop := context.AfterFunc(ctx, func() { c.Close() })
	defer stop()
	if err = initialize(c); err != nil {
		return Catalog{}, err
	}
	params := object{"includeHidden": false, "limit": 100}
	var out Catalog
	seen := map[string]bool{}
	for page := 0; page < 10; page++ {
		var list struct {
			Data []struct {
				Model             string
				Hidden, IsDefault bool
			}
			NextCursor string
		}
		if err = call(c, 3+page, "model/list", params, &list); err != nil {
			return Catalog{}, err
		}
		for _, m := range list.Data {
			if !m.Hidden && m.Model != "" && !seen[m.Model] {
				out.Models = append(out.Models, m.Model)
				seen[m.Model] = true
				if m.IsDefault {
					out.Default = m.Model
				}
			}
		}
		if list.NextCursor == "" {
			if includeQuota {
				deadline := time.Now().Add(4 * time.Second)
				_ = c.SetReadDeadline(deadline)
				_ = c.SetWriteDeadline(deadline)
				out.Quota, _ = readQuota(c, 4+page)
			}
			return out, nil
		}
		params["cursor"] = list.NextCursor
	}
	return Catalog{}, errors.New("codex: model catalog exceeds limit")
}

// Window exposes only usage for the signed-in Codex bucket. Times are Unix seconds.
type Window struct {
	UsedPercent        int
	WindowDurationMins int64
	ResetsAt           int64
}
type rateLimits struct{ Primary, Secondary *Window }

// RateLimits omits billing, account identity and unrelated service buckets.
func (e Engine) RateLimits(ctx context.Context) ([]Window, error) {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	c, err := e.connect(ctx)
	if err != nil {
		return nil, err
	}
	defer c.Close()
	stop := context.AfterFunc(ctx, func() { c.Close() })
	defer stop()
	if err = initialize(c); err != nil {
		return nil, err
	}
	return readQuota(c, 3)
}

func readQuota(c *websocket.Conn, id int) ([]Window, error) {
	var reply struct {
		RateLimits          rateLimits
		RateLimitsByLimitID map[string]rateLimits
	}
	if err := call(c, id, "account/rateLimits/read", object{}, &reply); err != nil {
		return nil, err
	}
	limits := reply.RateLimits
	if specific, ok := reply.RateLimitsByLimitID["codex"]; ok {
		limits = specific
	}
	var out []Window
	for _, w := range []*Window{limits.Primary, limits.Secondary} {
		if w != nil && w.UsedPercent >= 0 && w.UsedPercent <= 100 && w.WindowDurationMins > 0 {
			out = append(out, *w)
		}
	}
	return out, nil
}
