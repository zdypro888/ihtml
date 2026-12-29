package experience

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"sync"
	"unicode/utf8"
)

var ErrUnavailable = errors.New("experience unavailable in this turn")

// Reference pins a published revision, independent of its schema version.
type Reference struct{ Name, Revision string }
type Candidate struct {
	Reference
	Description string
}

// Loader must re-check current access using the authenticated user and
// channel captured by the host. Return the actual reference read from the
// current record. Changing or retiring a revision invalidates the old offer.
type Loader func(context.Context, Reference) (actual Reference, content string, err error)

// Exposure contains no procedure text or original task. A successful load
// proves neither adoption by the model nor acceptance by a reviewer.
type Exposure struct {
	Reference
	Loaded bool
}

// Selection is scoped to one turn. It never caches a loader result across
// invocations, including two concurrent loads of the same procedure.
type Selection struct {
	candidates []Candidate
	byName     map[string]Reference
	load       Loader
	scope      string
	mu         sync.Mutex
	loaded     map[string]bool
}

func NewSelection(candidates []Candidate, load Loader) (*Selection, error) {
	if load == nil || len(candidates) == 0 || len(candidates) > 64 {
		return nil, ErrUnavailable
	}
	s := &Selection{candidates: slices.Clone(candidates), byName: make(map[string]Reference, len(candidates)), load: load, loaded: map[string]bool{}}
	valid := func(v string, n int) bool {
		return len(v) <= n && v != "" && strings.TrimSpace(v) == v && utf8.ValidString(v) && !strings.ContainsRune(v, 0)
	}
	for _, c := range candidates {
		if !valid(c.Name, 128) || !valid(c.Revision, 256) || !valid(c.Description, 2048) {
			return nil, ErrUnavailable
		}
		if _, duplicate := s.byName[c.Name]; duplicate {
			return nil, ErrUnavailable
		}
		s.byName[c.Name] = c.Reference
	}
	ordered := slices.Clone(candidates)
	slices.SortFunc(ordered, func(a, b Candidate) int { return strings.Compare(a.Name, b.Name) })
	raw, _ := json.Marshal(ordered)
	sum := sha256.Sum256(raw)
	s.scope = hex.EncodeToString(sum[:])
	return s, nil
}

// Scope is stable under ranking changes and rotates when any candidate changes.
func (s *Selection) Scope() string {
	if s == nil {
		return ""
	}
	return s.scope
}
func (s *Selection) Candidates() []Candidate {
	if s == nil {
		return nil
	}
	return slices.Clone(s.candidates)
}

func (s *Selection) Load(ctx context.Context, name string) (body string, err error) {
	if s == nil || s.load == nil {
		return "", ErrUnavailable
	}
	ref, ok := s.byName[name]
	if !ok {
		return "", ErrUnavailable
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	// A provider error can include private storage or authorization details.
	defer func() {
		if recover() != nil {
			body = ""
			err = ErrUnavailable
		}
	}()
	got, content, err := s.load(ctx, ref)
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	if err != nil || got != ref || len(content) > 64<<10 || !utf8.ValidString(content) || strings.ContainsRune(content, 0) || strings.TrimSpace(content) == "" {
		return "", ErrUnavailable
	}
	s.mu.Lock()
	s.loaded[name] = true
	s.mu.Unlock()
	return content, nil
}

func (s *Selection) Exposures() []Exposure {
	if s == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Exposure, 0, len(s.candidates))
	for _, c := range s.candidates {
		out = append(out, Exposure{Reference: c.Reference, Loaded: s.loaded[c.Name]})
	}
	return out
}
