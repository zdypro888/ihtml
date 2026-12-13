package assistant

import (
	"context"
	"fmt"
	"testing"

	"github.com/zdypro888/ihtml"
)

// Measure the real publish path with one live subscriber and replay enabled.
// The input is a fixed mix of multi-byte text and JSON escapes.
func BenchmarkBackgroundPublish(b *testing.B) {
	for _, n := range []int{256, 2048, 4096} {
		b.Run(fmt.Sprintf("tokens=%d", n), func(b *testing.B) {
			backend, err := NewChecked(configFor(&fakeEngine{}))
			if err != nil {
				b.Fatal(err)
			}
			hub, err := NewBackgroundBackend(BackgroundConfig{Backend: backend, Lifetime: b.Context(), Key: func(context.Context, *ihtml.ChatSessionContext) (string, error) { return "bench", nil }})
			if err != nil {
				b.Fatal(err)
			}
			defer hub.Close()
			c, err := hub.NewSession(b.Context(), &ihtml.ChatSessionContext{User: "bench", Emit: func(ihtml.ChatStreamEvent) error { return nil }})
			if err != nil {
				b.Fatal(err)
			}
			defer c.Close()
			publish := c.(*backgroundAttachment).session.publish
			const token = "输出 <A> \n"
			b.ReportAllocs()
			b.SetBytes(int64(n * len(token)))
			for b.Loop() {
				if err := publish(ihtml.ChatStreamEvent{Type: ihtml.ChatStreamTurnStart, RunID: "run"}); err != nil {
					b.Fatal(err)
				}
				for i := range n {
					if err := publish(ihtml.ChatStreamEvent{Type: ihtml.ChatStreamAssistantDelta, RunID: "run", Seq: int64(i + 1), Delta: token}); err != nil {
						b.Fatal(err)
					}
				}
				if err := publish(ihtml.ChatStreamEvent{Type: ihtml.ChatStreamAssistantDone, RunID: "run"}); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}
