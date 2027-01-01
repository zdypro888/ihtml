package codex

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/gorilla/websocket"
)

var ErrNotInstalled = errors.New("codex: CLI not found")

func binary() (string, error) {
	paths := []string{"codex", "/usr/local/bin/codex"}
	if home, err := os.UserHomeDir(); err == nil {
		paths = append(paths, filepath.Join(home, ".local/bin/codex"))
	}
	if runtime.GOOS == "darwin" {
		paths = append(paths, "/opt/homebrew/bin/codex", "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex", "/Applications/Codex.app/Contents/Resources/codex")
	}
	for _, p := range paths {
		if path, err := exec.LookPath(p); err == nil {
			return path, nil
		}
	}
	return "", ErrNotInstalled
}

func (e Engine) connect(ctx context.Context) (*websocket.Conn, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	socket := e.socket
	if socket == "" {
		path := e.Binary
		if path == "" {
			var err error
			path, err = binary()
			if err != nil {
				return nil, err
			}
		}
		cmd := exec.CommandContext(ctx, path, "app-server", "daemon", "start")
		// The CLI discovers its own login. Do not export a separate
		// provider's credentials into a newly launched daemon.
		cmd.Env = []string{}
		for _, pair := range os.Environ() {
			key, _, _ := strings.Cut(pair, "=")
			switch strings.ToUpper(key) {
			case "OPENAI_API_KEY", "CODEX_API_KEY":
				continue
			}
			cmd.Env = append(cmd.Env, pair)
		}
		data, err := cmd.Output()
		var daemon struct{ SocketPath string }
		if err != nil || json.Unmarshal(data, &daemon) != nil || !filepath.IsAbs(daemon.SocketPath) {
			return nil, errors.New("codex: cannot discover local app-server daemon")
		}
		socket = daemon.SocketPath
	}
	dialer := websocket.Dialer{NetDialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", socket)
	}}
	conn, resp, err := dialer.DialContext(ctx, "ws://localhost/", nil)
	if resp != nil {
		resp.Body.Close()
	}
	if err != nil {
		return nil, errors.New("codex: daemon connection failed")
	}
	conn.SetReadLimit(8 << 20)
	return conn, nil
}

type object = map[string]any
type frame struct {
	ID     json.RawMessage
	Method string
	Params json.RawMessage
	Result json.RawMessage
	Error  json.RawMessage
}

func call(c *websocket.Conn, id int, method string, params object, out any) error {
	if err := c.WriteJSON(object{"id": id, "method": method, "params": params}); err != nil {
		return err
	}
	for {
		var f frame
		if err := c.ReadJSON(&f); err != nil {
			return err
		}
		if f.ID == nil {
			continue
		}
		var got int
		if f.Method != "" || json.Unmarshal(f.ID, &got) != nil || got != id || f.Error != nil {
			return errors.New("codex: " + method + " rejected")
		}
		if out != nil {
			return json.Unmarshal(f.Result, out)
		}
		return nil
	}
}
