package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/zdypro888/ihtml/chat"
)

func codexConfig(probeBase string, probeQuery []string) *chat.Config {
	return &chat.Config{
		Provider: chat.ProviderCodex, Model: "codex", AllowModelSelect: true,
		ShowCodexQuota: true, EnableAttachments: true, Stream: true, EnableDeepAgent: true, ConfirmWrites: true,
		RequestTimeout: 5 * time.Minute, MaxTurnDuration: 5 * time.Minute,
		ProbeBaseURL: probeBase, ProbeForwardQuery: probeQuery,
	}
}

// The local dual-mode shortcut is pinned to the official endpoint. Never
// pair the user's subscription or OpenAI key with an ambient gateway URL.
func localDualConfig(probeBase string, probeQuery []string) (*chat.Config, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	raw, err := os.ReadFile(filepath.Join(home, ".config", "credentials"))
	if err != nil {
		return nil, err
	}
	defer clear(raw)
	return dualFromJSON(raw, probeBase, probeQuery)
}

func dualFromJSON(raw []byte, probeBase string, probeQuery []string) (*chat.Config, error) {
	const endpoint = "https://api.openai.com/v1"
	var file struct {
		Services struct {
			OpenAI struct {
				Key     string `json:"api_key"`
				BaseURL string `json:"base_url"`
			} `json:"openai"`
		} `json:"services"`
	}
	if json.Unmarshal(raw, &file) != nil {
		return nil, errors.New("invalid credentials file")
	}
	service := file.Services.OpenAI
	key := strings.TrimSpace(service.Key)
	base := strings.TrimRight(strings.TrimSpace(service.BaseURL), "/")
	if key == "" || strings.ContainsAny(key, "\r\n") || base != "" && base != endpoint {
		return nil, errors.New("official OpenAI entry unavailable")
	}
	cfg := codexConfig(probeBase, probeQuery)
	cfg.Provider, cfg.OpenAIAPI, cfg.Model = chat.ProviderOpenAI, "responses", ""
	cfg.BaseURL, cfg.APIKey, cfg.EnableCodex = endpoint, key, true
	return cfg, nil
}
