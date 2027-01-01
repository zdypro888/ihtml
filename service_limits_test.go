package ihtml

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
)

func TestMutationKeepsStateReadable(t *testing.T) {
	for _, legacy := range []bool{false, true} {
		t.Run(fmt.Sprint("legacy=", legacy), func(t *testing.T) {
			ctx := t.Context()
			mem := NewMemoryStore()
			var store Store = mem
			if legacy {
				store = &legacyStoreView{Store: mem}
			}
			h := New(store, WithLimits(Limits{MaxKVKeysPerUser: -1}))
			defer h.Close()
			state := UserState{KV: map[string]json.RawMessage{}}
			for i := 0; i < MaxKVEntriesPerUser; i++ {
				state.KV[fmt.Sprint("k", i)] = json.RawMessage("0")
			}
			if err := mem.ReplaceUserState(ctx, "u", state); err != nil {
				t.Fatal(err)
			}
			before, _ := mem.UserState(ctx, "u")
			for name, write := range map[string]func() error{
				"create": func() error { return h.KVSet(ctx, "u", "new", json.RawMessage("0")) },
				"conditional": func() error {
					_, err := h.KVCompareAndSet(ctx, "u", "new", json.RawMessage("0"), MissingKVRevision)
					return err
				},
				"errors": func() error { return h.ReportErrors(ctx, "u", []PageError{{Message: "oops"}}) },
				"pages":  func() error { return h.SetPage(ctx, "u", Page{Name: "home", Title: "Home"}) },
			} {
				if err := write(); err == nil {
					t.Fatalf("%s wrote beyond hard key limit", name)
				}
				after, _ := mem.UserState(ctx, "u")
				if before.Version != after.Version || len(after.KV) != len(before.KV) {
					t.Fatalf("%s changed state on failure", name)
				}
			}
			if err := h.KVSet(ctx, "u", "k0", json.RawMessage("1")); err != nil {
				t.Fatal(err)
			}
			export, err := h.ExportUser(ctx, "u")
			if err != nil {
				t.Fatal(err)
			}
			if err = h.ImportUser(ctx, "copy", export); err != nil {
				t.Fatal(err)
			}
			if v, err := h.KVGet(ctx, "copy", "k0"); err != nil || string(v) != "1" {
				t.Fatal(string(v), err)
			}
		})
	}
}

func TestRevisionMetadataRejectedBeforeCommit(t *testing.T) {
	mem := NewMemoryStore()
	h := New(mem)
	defer h.Close()
	for _, v := range []struct{ by, note string }{
		{"api", strings.Repeat("x", maxRevisionNoteBytes+1)},
		{strings.Repeat("x", maxRevisionByBytes+1), "note"},
	} {
		if err := h.PutItems(t.Context(), "u", []Item{{ID: "a", Type: ItemHTML, Content: "hello"}}, v.by, v.note); err == nil {
			t.Fatal("accepted oversized snapshot metadata")
		}
	}
	if state, err := mem.UserState(t.Context(), "u"); err != nil || state.Version != 0 {
		t.Fatalf("unexpected version %v: %v", state.Version, err)
	}
	if err := h.PutItems(t.Context(), "u", []Item{{ID: "ok", Type: ItemHTML, Content: "ok"}}, "api", "ok"); err != nil {
		t.Fatal(err)
	}
}

func TestPageErrorsFitEncodedStorage(t *testing.T) {
	h := New(NewMemoryStore())
	defer h.Close()
	errs := make([]PageError, MaxPageErrors)
	for i := range errs {
		errs[i] = PageError{ItemID: fmt.Sprint(i), Message: strings.Repeat("<", 2048), Stack: strings.Repeat("\x00", 4096)}
	}
	if err := h.ReportErrors(t.Context(), "u", errs); err != nil {
		t.Fatal(err)
	}
	got, err := h.PageErrors(t.Context(), "u")
	if err != nil || len(got) == 0 || got[0].ItemID != "0" || got[0].Message != errs[0].Message {
		t.Fatalf("errors unreadable: %d %v", len(got), err)
	}
	if err := h.KVSet(t.Context(), "u", "next", json.RawMessage("1")); err != nil {
		t.Fatal(err)
	}
}

// A legacy store may stop accepting the request context just after EraseUser.
type cancelLegacyDuringWrite struct {
	Store
	cancel context.CancelFunc
}

func (s *cancelLegacyDuringWrite) ReplaceItems(ctx context.Context, user string, items []Item) error {
	if s.cancel != nil {
		s.cancel()
		s.cancel = nil
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	return s.Store.ReplaceItems(ctx, user, items)
}

func TestLegacyRestoreSurvivesRequestCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	mem := NewMemoryStore()
	if err := mem.ReplaceUserState(ctx, "u", UserState{Items: []Item{{ID: "old", Type: ItemHTML, Content: "old"}}, KV: map[string]json.RawMessage{"k": json.RawMessage("1")}}); err != nil {
		t.Fatal(err)
	}
	h := New(&cancelLegacyDuringWrite{Store: mem, cancel: cancel})
	defer h.Close()
	err := h.PutItems(ctx, "u", []Item{{ID: "new", Type: ItemHTML, Content: "new"}}, "api", "test")
	if !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	got, err := mem.UserState(t.Context(), "u")
	if err != nil || len(got.Items) != 1 || got.Items[0].ID != "old" || string(got.KV["k"]) != "1" || len(got.Revisions) != 0 {
		t.Fatalf("lost original data after cancellation: %+v, %v", got, err)
	}
}

func TestQueuedItemEventsOwnTheirData(t *testing.T) {
	h := New(NewMemoryStore())
	defer h.Close()
	ch, done := h.opts.broadcaster.Subscribe("u")
	defer done()
	meta := map[string]string{"slot": "saved"}
	if err := h.PutItems(t.Context(), "u", []Item{{ID: "x", Type: ItemHTML, Content: "ok", Meta: meta}}, "api", ""); err != nil {
		t.Fatal(err)
	}
	meta["slot"] = "changed"
	removed, err := h.DeleteItems(t.Context(), "u", []string{"x"}, "api", "")
	if err != nil || len(removed) != 1 {
		t.Fatal(removed, err)
	}
	removed[0] = "changed"
	put, del := <-ch, <-ch
	if len(put.Items) != 1 || put.Items[0].Meta["slot"] != "saved" || len(del.IDs) != 1 || del.IDs[0] != "x" {
		t.Fatalf("queued events aliased caller data: %+v %+v", put, del)
	}
}

func TestLegacyQuotaAccountsForBytesAndOverwrites(t *testing.T) {
	s := NewMemoryStore()
	ctx := t.Context()
	// Reuse one buffer so the fixture represents 32 MiB with minimal allocation.
	key := func(i int) string { return fmt.Sprintf("__ihtml.test-%02d", i) }
	raw := json.RawMessage(`"` + strings.Repeat("a", maxInternalKVValueSize-len(key(0))-2) + `"`)
	u := s.user("u", true)
	for i := range MaxUserKVBytes / maxInternalKVValueSize {
		u.kv[key(i)] = raw
	}
	h := New(&legacyStoreView{Store: s})
	defer h.Close()
	if err := h.KVSet(ctx, "u", "x", json.RawMessage("1")); err == nil || !strings.Contains(err.Error(), "kv data exceeds") {
		t.Fatal(err)
	}
	if err := s.KVDelete(ctx, "u", key(0)); err != nil {
		t.Fatal(err)
	}
	if err := h.KVSet(ctx, "u", "x", json.RawMessage("1")); err != nil {
		t.Fatal(err)
	}
	if err := h.KVSet(ctx, "u", "x", json.RawMessage("2")); err != nil {
		t.Fatal(err)
	}
}

func TestVersionedQuotaAccountsForValueGrowth(t *testing.T) {
	s := NewMemoryStore()
	u := s.user("u", true)
	raw := json.RawMessage(`"` + strings.Repeat("a", maxInternalKVValueSize-len("__ihtml.test-00")-2) + `"`)
	for i := range MaxUserKVBytes / maxInternalKVValueSize {
		u.kv[fmt.Sprintf("__ihtml.test-%02d", i)] = raw
	}
	u.kv["__ihtml.test-00"] = append(append([]byte(nil), raw[:len(raw)-3]...), '"')
	u.kv["x"] = json.RawMessage("1")
	h := New(s)
	defer h.Close()
	if _, err := h.KVCompareAndSet(t.Context(), "u", "x", json.RawMessage("22"), kvValueRevision(u.kv["x"])); err == nil || !strings.Contains(err.Error(), "kv data exceeds") {
		t.Fatal(err)
	}
	if string(s.user("u", false).kv["x"]) != "1" {
		t.Fatal("failed growth changed original value")
	}
}

func BenchmarkKVSetWithHistory(b *testing.B) {
	store := NewMemoryStore()
	h := New(store)
	defer h.Close()
	state := UserState{KV: map[string]json.RawMessage{}}
	value := json.RawMessage(`"` + strings.Repeat("x", 8190) + `"`)
	for i := range 128 {
		state.KV[fmt.Sprint("k", i)] = value
	}
	for i := range 50 {
		state.Revisions = append(state.Revisions, Revision{ID: fmt.Sprint("r", i), Items: []Item{{ID: "card", Type: ItemHTML, Content: "hello"}}})
	}
	if err := store.ReplaceUserState(b.Context(), "u", state); err != nil {
		b.Fatal(err)
	}
	b.ReportAllocs()
	for b.Loop() {
		if err := h.KVSet(b.Context(), "u", "k0", value); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkFileStoreSnapshot(b *testing.B) {
	s, err := NewFileStore(b.TempDir())
	if err != nil {
		b.Fatal(err)
	}
	state := UserState{KV: map[string]json.RawMessage{}}
	value := json.RawMessage(`"<b>&` + strings.Repeat("x", 8190) + `"`)
	for i := range 128 {
		state.KV[fmt.Sprint("k", i)] = value
	}
	if err = s.ReplaceUserState(b.Context(), "u", state); err != nil {
		b.Fatal(err)
	}
	b.ReportAllocs()
	for b.Loop() {
		current, err := s.UserState(b.Context(), "u")
		if err != nil {
			b.Fatal(err)
		}
		if err = s.ReplaceUserStateVersioned(b.Context(), "u", current, current.Version); err != nil {
			b.Fatal(err)
		}
	}
}

func TestFullKVStoreCanRollBackItemOnlyRevision(t *testing.T) {
	ctx := t.Context()
	store := NewMemoryStore()
	h := New(store, WithLimits(Limits{MaxKVKeysPerUser: -1}))
	defer h.Close()
	state := UserState{KV: make(map[string]json.RawMessage, MaxKVEntriesPerUser)}
	for i := range MaxKVEntriesPerUser {
		state.KV[fmt.Sprint("key", i)] = json.RawMessage("0")
	}
	if err := store.ReplaceUserState(ctx, "u", state); err != nil {
		t.Fatal(err)
	}
	if err := h.PutItems(ctx, "u", []Item{{ID: "new", Type: ItemHTML, Content: "text"}}, "api", ""); err != nil {
		t.Fatal(err)
	}
	revs, err := h.ListRevisions(ctx, "u")
	if err != nil || len(revs) != 1 {
		t.Fatalf("missing revision: %v %v", revs, err)
	}
	if err := h.Rollback(ctx, "u", revs[0].ID, "api"); err != nil {
		t.Fatal(err)
	}
	got, err := store.UserState(ctx, "u")
	if err != nil || len(got.KV) != MaxKVEntriesPerUser || len(got.Items) != 0 {
		t.Fatalf("failed rollback: keys=%d items=%d err=%v", len(got.KV), len(got.Items), err)
	}
}

func TestExportAfterLimitsReduced(t *testing.T) {
	ctx := t.Context()
	store := NewMemoryStore()
	before := New(store)
	defer before.Close()
	for _, id := range []string{"a", "b"} {
		if err := before.KVSet(ctx, "u", id, json.RawMessage("1")); err != nil {
			t.Fatal(err)
		}
		if err := before.PutItems(ctx, "u", []Item{{ID: id, Type: ItemHTML, Content: id}}, "api", ""); err != nil {
			t.Fatal(err)
		}
	}
	for _, opt := range []Option{WithLimits(Limits{MaxKVKeysPerUser: 1}), WithMaxRevisions(1)} {
		h := New(store, opt)
		defer h.Close()
		backup, err := h.ExportUser(ctx, "u")
		if err != nil {
			t.Error(err)
			continue
		}
		if len(backup.KV) != 2 || len(backup.Revisions) != 2 {
			t.Fatal("backup was truncated")
		}
		if err := h.ImportUser(ctx, "restricted", backup); err == nil {
			t.Fatal("import ignored the lower quota")
		}
		if err := before.ImportUser(ctx, "restored", backup); err != nil {
			t.Fatal(err)
		}
	}
}

func TestExportEmptyItemsAsArray(t *testing.T) {
	fs, err := NewFileStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for _, store := range []Store{NewMemoryStore(), fs} {
		h := New(store)
		defer h.Close()
		data, err := h.ExportUser(t.Context(), "empty")
		if err != nil || data.Items == nil {
			t.Errorf("%T returned null items: %v", store, err)
		}
	}
}
