package codex

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"slices"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/zdypro888/ihtml/internal/release"
)

func TestCatalogOneConnection(t *testing.T) {
	for _, mode := range []string{"models", "quota", "unavailable"} {
		t.Run(mode, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			dir := testSocketDir(t)
			path := dir + "/rpc"
			listener, err := net.Listen("unix", path)
			if err != nil {
				t.Fatal(err)
			}
			done := make(chan struct{})
			srv := http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				c, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
				if err != nil {
					t.Error(err)
					return
				}
				defer close(done)
				defer c.Close()
				c.SetReadDeadline(time.Now().Add(4 * time.Second))
				for index, method := range []string{"initialize", "initialized", "account/read", "model/list", "model/list", "account/rateLimits/read"} {
					if method == "account/rateLimits/read" && mode == "models" {
						break
					}
					var f frame
					if err := c.ReadJSON(&f); err != nil || f.Method != method {
						t.Errorf("want %s, got %s: %v", method, f.Method, err)
						return
					}
					var result object
					switch method {
					case "initialize":
						var p struct {
							ClientInfo struct{ Name, Version string }
						}
						if json.Unmarshal(f.Params, &p) != nil || p.ClientInfo.Name != "ihtml" || p.ClientInfo.Version != release.Version {
							t.Errorf("unexpected App Server implementation: %+v", p.ClientInfo)
						}
					case "initialized":
						continue
					case "account/read":
						result = object{"account": object{"type": "chatgpt"}}
					case "model/list":
						if index == 3 {
							result = object{"data": []object{{"model": "a"}, {"model": "hidden", "hidden": true}}, "nextCursor": "page2"}
						} else {
							var p struct{ Cursor string }
							if json.Unmarshal(f.Params, &p) != nil || p.Cursor != "page2" {
								t.Error("missing cursor")
							}
							result = object{"data": []object{{"model": "a"}, {"model": "b", "isDefault": true}}}
						}
					case "account/rateLimits/read":
						if string(f.ID) != "5" {
							t.Error("quota reused a model/list request ID")
						}
						if mode == "unavailable" {
							c.WriteJSON(object{"id": f.ID, "error": object{"code": -1}})
							return
						}
						result = object{"rateLimitsByLimitId": object{"codex": object{"primary": object{"usedPercent": 22, "windowDurationMins": 300}, "secondary": object{"usedPercent": 200, "windowDurationMins": 300}}}}
					}
					if err := c.WriteJSON(object{"id": f.ID, "result": result}); err != nil {
						t.Error(err)
						return
					}
				}
				if _, _, err := c.ReadMessage(); err == nil {
					t.Error("unexpected extra call")
				}
			})}
			go srv.Serve(listener)
			defer srv.Close()
			got, err := (Engine{socket: path}).Discover(ctx, mode != "models")
			if err != nil || got.Default != "b" || !slices.Equal(got.Models, []string{"a", "b"}) {
				t.Fatalf("unexpected catalog %+v %v", got, err)
			}
			if mode == "quota" {
				if len(got.Quota) != 1 || got.Quota[0].UsedPercent != 22 {
					t.Fatal(got.Quota)
				}
			} else if len(got.Quota) != 0 {
				t.Fatal(got.Quota)
			}
			select {
			case <-done:
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
		})
	}
}
