package authorization

import (
	"encoding/json"
	"errors"
	"fmt"
	"testing"
	"time"
)

func TestStorePlanCopiesAreIndependent(t *testing.T) {
	m, record := fixture(t)
	ctx := t.Context()
	active, err := m.Activate(ctx, record.Binding, record.ID, record.Digest)
	if err != nil {
		t.Fatal(err)
	}
	list, err := m.List(ctx, record.Binding)
	if err != nil || len(list) != 1 {
		t.Fatal(err)
	}
	saved, err := m.Get(ctx, record.Binding, record.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, snapshot := range []Record{active, list[0], saved, record} {
		if snapshot.Plan.Targets[0] != "one" || !json.Valid(snapshot.Plan.Arguments) {
			t.Fatal("mutable plan data shared between snapshots")
		}
		snapshot.Plan.Targets[0] = "changed"
		snapshot.Plan.Arguments[0] = '!'
	}
	got, err := m.Get(ctx, record.Binding, record.ID)
	if err != nil || got.Plan.Targets[0] != "one" || !json.Valid(got.Plan.Arguments) {
		t.Fatalf("storage aliased plan snapshots: %v", err)
	}
}

func BenchmarkMemoryGrantSnapshot(b *testing.B) {
	store := NewMemoryStore()
	p := Plan{Tool: "update", ContractVersion: "v1", Arguments: json.RawMessage(`{"id":"placeholder"}`), TargetPointer: "/id"}
	for i := range MaxTargets {
		p.Targets = append(p.Targets, fmt.Sprint("item-", i))
	}
	r, err := New(store).Prepare(b.Context(), Binding{Owner: "owner", Conversation: "conversation", Capability: "cap"}, p, time.Now().Add(time.Hour))
	if err != nil {
		b.Fatal(err)
	}
	b.ReportAllocs()
	for b.Loop() {
		if _, err := store.Get(b.Context(), r.Binding, r.ID); err != nil {
			b.Fatal(err)
		}
	}
}

func TestExpiredGrantRejectsDelayedOperations(t *testing.T) {
	_, r := fixture(t)
	ctx := t.Context()
	r.CreatedAt = time.Now().Add(-2 * time.Hour).UTC()
	r.UpdatedAt = r.CreatedAt
	r.ExpiresAt = r.CreatedAt.Add(time.Hour)
	r.Digest = recordDigest(r)
	requested := r.CreatedAt.Add(time.Minute)
	for _, state := range []string{Pending, Active} {
		store := NewMemoryStore()
		r.State = state
		if err := store.Create(ctx, r); err != nil {
			t.Fatal(err)
		}
		if state == Pending {
			if _, err := store.Activate(ctx, r.Binding, r.ID, r.Digest, requested); !errors.Is(err, ErrDenied) {
				t.Errorf("expired grant activated: %v", err)
			}
		} else {
			key := TargetKey("one")
			_, err := store.Claim(ctx, ClaimRequest{ID: r.ID, Binding: r.Binding, Digest: r.Digest, Key: key, Invocation: InvocationKey(r, key), Now: requested})
			if !errors.Is(err, ErrDenied) {
				t.Errorf("expired grant claimed: %v", err)
			}
		}
	}
}
