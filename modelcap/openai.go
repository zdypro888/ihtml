// Package modelcap describes known wire requirements independently of any
// SDK, credential or HTTP transport. Hosts and workers can share these rules.
package modelcap

import (
	"strings"
	"time"
)

const (
	Auto            = "auto"
	ChatCompletions = "chat_completions"
	Responses       = "responses"
)

// OpenAIModel describes only confirmed restrictions. An unknown model or
// gateway alias keeps its caller's settings. Requiring reasoning does not by
// itself imply that Chat Completions cannot use functions.
type OpenAIModel struct {
	RequiresResponsesTools bool
	MinimumEffort          string
	OmitTemperature        bool
}

// OpenAI looks up an exact model, including a valid dated snapshot. In
// particular a user alias such as gpt-6.1-sol-custom is not a snapshot.
func OpenAI(model string) OpenAIModel {
	name := strings.TrimSpace(model)
	if n := len(name); n > 11 && name[n-11] == '-' {
		if _, err := time.Parse(time.DateOnly, name[n-10:]); err == nil {
			name = name[:n-11]
		}
	}
	switch name {
	case "gpt-6-astra", "gpt-6.1-sol", "gpt-6.3-astra":
		return OpenAIModel{RequiresResponsesTools: true, MinimumEffort: "low", OmitTemperature: true}
	case "gpt-6.2-astra", "gpt-6.2-sol":
		return OpenAIModel{MinimumEffort: "low"}
	case "gpt-6.1-terra":
		return OpenAIModel{RequiresResponsesTools: true}
	default:
		return OpenAIModel{}
	}
}

// API preserves an explicit selection. Automatic mode chooses Responses for
// known function-tool requirements and preserves Chat for other endpoints.
func (m OpenAIModel) API(configured string) string {
	switch selected := strings.TrimSpace(configured); selected {
	case "", Auto:
		if m.RequiresResponsesTools {
			return Responses
		}
		return ChatCompletions
	default:
		return selected
	}
}

// Effort preserves the provider default when an effort wasn't supplied.
func (m OpenAIModel) Effort(requested string) string {
	if m.MinimumEffort != "" {
		switch strings.ToLower(strings.TrimSpace(requested)) {
		case "none", "minimal":
			return m.MinimumEffort
		}
	}
	return requested
}
