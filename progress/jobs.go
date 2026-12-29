package progress

import (
	"errors"
	"slices"
	"strings"
)

// Job is the read model for mountChat.tasks. Hosts construct one after
// authorization. Open is navigation ("details" or "review"), never a
// decision. Submission, acceptance and execution are independent facts.
type Job struct {
	ID       string    `json:"id"`
	Version  string    `json:"version"`
	Title    string    `json:"title"`
	Summary  string    `json:"summary,omitempty"`
	Progress *Snapshot `json:"progress,omitempty"`
	Open     string    `json:"open,omitempty"`
	Actions  []string  `json:"actions,omitempty"`
	Download string    `json:"download,omitempty"`
}

type JobPage struct {
	Items  []Job  `json:"items"`
	Cursor string `json:"cursor,omitempty"`
}

// Dispatch describes the current lease state, never client-supplied data.
// Pausing holds future dispatch and preserves the current retry deadline.
// Replay of a finished or uncertain call cannot be authorized here.
type Dispatch struct {
	ID, Version string
	State       string // queued or retry_wait
	Paused      bool
	// Retryable must be explicitly granted for an already scheduled retry.
	Retryable bool
}

const (
	Pause  = "pause"
	Resume = "resume"
	Retry  = "retry"
)

// Actions is also used under lock at execution. The host must independently
// validate the current actor, target and authorization for that transition.
func (d Dispatch) Actions() []string {
	if strings.TrimSpace(d.ID) == "" || strings.TrimSpace(d.Version) == "" || d.State != "queued" && d.State != "retry_wait" {
		return nil
	}
	if d.Paused {
		return []string{Resume}
	}
	if d.State == "retry_wait" && d.Retryable {
		return []string{Pause, Retry}
	}
	return []string{Pause}
}

type Control struct {
	ID      string `json:"id"`
	Version string `json:"version"`
	Action  string `json:"action"`
}

var (
	ErrJobChanged         = errors.New("job version or identity changed")
	ErrControlUnavailable = errors.New("job control unavailable")
)

// Next checks a control against the current record. The returned intent is
// inert. Commit it and a fresh version atomically in the host's queue. A
// retry advances the existing schedule and never creates a second execution.
func (d Dispatch) Next(control Control) (DispatchChange, error) {
	if d.ID != control.ID || d.Version != control.Version {
		return DispatchChange{}, ErrJobChanged
	}
	if !slices.Contains(d.Actions(), control.Action) {
		return DispatchChange{}, ErrControlUnavailable
	}
	return DispatchChange{Paused: control.Action == Pause, RetryNow: control.Action == Retry}, nil
}

type DispatchChange struct {
	Paused   bool
	RetryNow bool
}
