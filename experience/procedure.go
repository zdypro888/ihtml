// Package experience supports versioned, host-approved procedures for agents.
// The host owns recall, publication, live permissions and review evidence.
package experience

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"unicode/utf8"
)

// SchemaVersion describes the document format, not a publication revision.
const SchemaVersion = 1

var ErrInvalidProcedure = errors.New("invalid skill content")

type Procedure struct {
	Version     int    `json:"version"`
	Trigger     string `json:"trigger"`
	Summary     string `json:"summary"`
	Procedure   string `json:"procedure"`
	Constraints string `json:"constraints"`
}

func NewProcedure(trigger, summary, steps, constraints string) Procedure {
	return Procedure{Version: SchemaVersion, Trigger: strings.TrimSpace(trigger), Summary: strings.TrimSpace(summary),
		Procedure: strings.TrimSpace(steps), Constraints: strings.TrimSpace(constraints)}
}

func (p Procedure) Validate() error {
	if p.Version != SchemaVersion {
		return fmt.Errorf("%w: unsupported version %d", ErrInvalidProcedure, p.Version)
	}
	if strings.TrimSpace(p.Trigger) == "" || strings.TrimSpace(p.Summary) == "" || strings.TrimSpace(p.Procedure) == "" {
		return fmt.Errorf("%w: trigger, summary, and procedure are required", ErrInvalidProcedure)
	}
	for _, value := range []string{p.Trigger, p.Summary, p.Procedure, p.Constraints} {
		if !utf8.ValidString(value) || strings.ContainsRune(value, 0) {
			return ErrInvalidProcedure
		}
	}
	return nil
}

func (p Procedure) Encode() (string, error) {
	if err := p.Validate(); err != nil {
		return "", err
	}
	raw, err := json.Marshal(NewProcedure(p.Trigger, p.Summary, p.Procedure, p.Constraints))
	return string(raw), err
}

// Decode accepts a single, unambiguous document. Never use presentation
// labels, original task text or reviewer notes as the storage format.
func Decode(raw string) (Procedure, error) {
	if !utf8.ValidString(raw) {
		return Procedure{}, ErrInvalidProcedure
	}
	decoder := json.NewDecoder(strings.NewReader(raw))
	if token, err := decoder.Token(); err != nil || token != json.Delim('{') {
		return Procedure{}, ErrInvalidProcedure
	}
	var p Procedure
	fields := map[string]any{"version": &p.Version, "trigger": &p.Trigger, "summary": &p.Summary, "procedure": &p.Procedure, "constraints": &p.Constraints}
	for decoder.More() {
		key, err := decoder.Token()
		name, ok := key.(string)
		field := fields[name]
		if err != nil || !ok || field == nil {
			return Procedure{}, ErrInvalidProcedure
		}
		var data json.RawMessage
		if decoder.Decode(&data) != nil || bytes.Equal(data, []byte("null")) || json.Unmarshal(data, field) != nil {
			return Procedure{}, ErrInvalidProcedure
		}
		delete(fields, name)
	}
	if token, err := decoder.Token(); err != nil || token != json.Delim('}') {
		return Procedure{}, ErrInvalidProcedure
	}
	if _, err := decoder.Token(); !errors.Is(err, io.EOF) {
		return Procedure{}, ErrInvalidProcedure
	}
	if err := p.Validate(); err != nil {
		return Procedure{}, err
	}
	return NewProcedure(p.Trigger, p.Summary, p.Procedure, p.Constraints), nil
}

func (p Procedure) SearchText() string {
	return strings.Join([]string{p.Trigger, p.Summary, p.Procedure, p.Constraints}, "\n")
}
