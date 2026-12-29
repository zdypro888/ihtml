package experience

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

func TestProcedureContract(t *testing.T) {
	p := NewProcedure(" reports ", "review", "check source", "never publish")
	raw, err := p.Encode()
	if err != nil {
		t.Fatal(err)
	}
	got, err := Decode(raw)
	if err != nil || got != p || !strings.HasPrefix(got.SearchText(), "reports\nreview\n") {
		t.Fatal(got, err)
	}
	for _, invalid := range []string{raw + raw, raw + " true", strings.Replace(raw, `"version":1`, `"version":2`, 1), strings.Replace(raw, "reports", " ", 1),
		`{"trigger":"private",` + raw[1:], `{"Version":1,` + raw[1:], `{"extra":0,` + raw[1:]} {
		if _, err := Decode(invalid); !errors.Is(err, ErrInvalidProcedure) {
			t.Fatal("accepted invalid procedure")
		}
	}
}

func TestSelectionRechecksAndRecordsSuccessfulLoadsOnly(t *testing.T) {
	a := Candidate{Reference{"sales", "1"}, "quarterly"}
	b := Candidate{Reference{"finance", "2"}, "review"}
	var live atomic.Bool
	var calls atomic.Int32
	load := func(_ context.Context, ref Reference) (Reference, string, error) {
		calls.Add(1)
		if ref == b.Reference {
			ref.Revision = "3"
			return ref, "different", nil
		}
		if !live.Load() {
			return ref, "private", errors.New("private details")
		}
		return ref, "check totals", nil
	}
	list := []Candidate{a, b}
	sel, err := NewSelection(list, load)
	if err != nil {
		t.Fatal(err)
	}
	slices.Reverse(list)
	other, _ := NewSelection(list, load)
	if sel.Scope() != other.Scope() || sel.Candidates()[0] != a {
		t.Fatal("unstable scope or alias")
	}
	if _, err := sel.Load(t.Context(), "unknown"); err == nil || calls.Load() != 0 {
		t.Fatal("unlisted name reached loader")
	}
	for _, name := range []string{a.Name, b.Name} {
		if body, err := sel.Load(t.Context(), name); body != "" || err != ErrUnavailable {
			t.Fatal("untrusted body or error")
		}
	}
	if sel.Exposures()[0].Loaded || sel.Exposures()[1].Loaded {
		t.Fatal("failed loads marked successful")
	}
	live.Store(true)
	var group sync.WaitGroup
	for range 16 {
		group.Go(func() {
			if body, err := sel.Load(t.Context(), "sales"); err != nil || body != "check totals" {
				t.Error("failed to load")
			}
			_ = sel.Exposures()
		})
	}
	group.Wait()
	live.Store(false)
	if body, err := sel.Load(t.Context(), "sales"); err != ErrUnavailable || body != "" {
		t.Fatal("revoked load replayed")
	}
	if len(sel.Exposures()) != 2 || !sel.Exposures()[0].Loaded || sel.Exposures()[1].Loaded {
		t.Fatal(sel.Exposures())
	}
	if _, err := NewSelection([]Candidate{a, a}, load); err == nil {
		t.Fatal("accepted ambiguous identity")
	}
}
