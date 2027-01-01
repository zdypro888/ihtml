package codex

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

// Optional check of an installed CLI. No credentials, login request,
// tools executed, turn/start or external listener. Use a throwaway profile
// and a private local process rather than the operator's running daemon.
func TestOfflineProtocol(t *testing.T) {
	path := os.Getenv("IHTML_CODEX_OFFLINE_CLI")
	if path == "" {
		t.Skip("IHTML_CODEX_OFFLINE_CLI not set")
	}
	if !filepath.IsAbs(path) {
		t.Fatal("expected absolute CLI path")
	}
	dir, err := os.MkdirTemp("/tmp", "ih-probe-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	for _, name := range []string{"work", "home", "profile", "tmp"} {
		if err := os.Mkdir(filepath.Join(dir, name), 0700); err != nil {
			t.Fatal(err)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	socket := filepath.Join(dir, "rpc")
	cmd := exec.CommandContext(ctx, path, "app-server", "--listen", "unix://"+socket)
	cmd.Dir = filepath.Join(dir, "work")
	cmd.Env = []string{"HOME=" + filepath.Join(dir, "home"), "CODEX_HOME=" + filepath.Join(dir, "profile"),
		"PATH=/usr/bin:/bin", "TMPDIR=" + filepath.Join(dir, "tmp")}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { cancel(); _ = cmd.Wait() }()
	engine := Engine{socket: socket}
	tick := time.NewTicker(50 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		case <-tick.C:
			c, err := engine.connect(ctx)
			if err != nil {
				continue
			}
			defer c.Close()
			if err := initialize(c); !errors.Is(err, ErrLogin) {
				t.Fatal("expected a signed-out profile", err)
			}
			spec := object{"type": "function", "description": "Read a synthetic value", "name": "read_value", "inputSchema": object{"type": "object", "properties": object{}}}
			if _, err := isolatedThread(c, "", "Use only the supplied host tools.", []object{spec}); err != nil {
				t.Fatal(err)
			}
			return
		}
	}
}
