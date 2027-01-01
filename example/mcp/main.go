// Run as a local stdio child process with a trusted, fixed file store and user.
package main

import (
	"context"
	"flag"
	"log"
	"os"
	"os/signal"
	"strings"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/zdypro888/ihtml"
	"github.com/zdypro888/ihtml/mcp"
	"github.com/zdypro888/ihtml/uitools"
)

func main() {
	data := flag.String("data", "", "existing ihtml file store directory")
	user := flag.String("user", "", "fixed ihtml user to expose to this client (read-only)")
	flag.Parse()
	info, err := os.Stat(*data)
	if err != nil || !info.IsDir() || strings.TrimSpace(*user) == "" {
		log.Fatal("provide -data and -user")
	}
	store, err := ihtml.NewFileStore(*data)
	if err != nil {
		log.Fatal(err)
	}
	h, err := ihtml.NewHandler(store)
	if err != nil {
		log.Fatal(err)
	}
	defer h.Close()
	service, err := ihtml.ScopeService(h, *user)
	if err != nil {
		log.Fatal(err)
	}
	server, err := mcp.NewServer(uitools.Runtime{Service: service}, nil)
	if err != nil {
		log.Fatal(err)
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt)
	defer cancel()
	if err = server.Run(ctx, &sdk.StdioTransport{}); err != nil && ctx.Err() == nil {
		log.Fatal(err)
	}
}
