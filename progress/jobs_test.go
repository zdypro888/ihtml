package progress

import (
	"errors"
	"slices"
	"testing"
)

func TestDispatchControlsRequireAnExactFreshRecord(t *testing.T) {
	d := Dispatch{ID: "8", Version: "v1", State: "queued"}
	cmd := Control{ID: "8", Version: "v1", Action: Pause}
	if change, err := d.Next(cmd); err != nil || !change.Paused || change.RetryNow {
		t.Fatal(change, err)
	}
	d.Paused = true
	d.Version = "v2"
	if _, err := d.Next(cmd); !errors.Is(err, ErrJobChanged) {
		t.Fatal(err)
	}
	cmd.Version = "v2"
	if _, err := d.Next(cmd); !errors.Is(err, ErrControlUnavailable) {
		t.Fatal(err)
	}
	cmd.Action = Resume
	if change, err := d.Next(cmd); err != nil || change.Paused || change.RetryNow {
		t.Fatal(change, err)
	}
	cmd.ID = "9"
	if _, err := d.Next(cmd); !errors.Is(err, ErrJobChanged) {
		t.Fatal(err)
	}
	for _, state := range []string{"", "claimed", "running", "completed", "cancelled", "unknown", "awaiting_input", "submitted", "accepted", "failed"} {
		d.State = state
		d.Retryable = true
		if len(d.Actions()) != 0 {
			t.Fatalf("offered actions for %q", state)
		}
	}
}

func TestDispatchNeverRepeatsACompletedAttempt(t *testing.T) {
	d := Dispatch{ID: "8", Version: "v1", State: "retry_wait"}
	cmd := Control{ID: "8", Version: "v1", Action: Retry}
	if _, err := d.Next(cmd); !errors.Is(err, ErrControlUnavailable) {
		t.Fatal(err)
	}
	d.Retryable = true
	if !slices.Equal(d.Actions(), []string{Pause, Retry}) {
		t.Fatal(d.Actions())
	}
	if change, err := d.Next(cmd); err != nil || change.Paused || !change.RetryNow {
		t.Fatal(change, err)
	}
	d.Paused = true
	if _, err := d.Next(cmd); !errors.Is(err, ErrControlUnavailable) {
		t.Fatal(err)
	}
}
