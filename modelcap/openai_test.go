package modelcap

import "testing"

func TestProfiles(t *testing.T) {
	for _, c := range []struct{ name, effort, api string }{
		{"gpt-6.3-astra", "low", Responses}, {" gpt-6.1-sol ", "low", Responses},
		{"gpt-6-astra", "low", Responses}, {"gpt-6.3-astra-2026-12-02", "low", Responses},
		{"gpt-6.1-terra-2026-10-26", "none", Responses},
		{"gpt-6.2-astra", "low", ChatCompletions}, {"gpt-6.2-sol", "low", ChatCompletions},
		{"gpt-6.1-sol-custom", "none", ChatCompletions}, {"gpt-6.3-astra-2026-13-41", "none", ChatCompletions},
		{"gpt-6.3-astra-custom", "none", ChatCompletions}, {"gpt-6.1-terra-local", "none", ChatCompletions},
		{"acme", "none", ChatCompletions},
	} {
		p := OpenAI(c.name)
		if p.API("") != c.api || p.API(Auto) != c.api || p.Effort("none") != c.effort || p.API(ChatCompletions) != ChatCompletions || p.API(Responses) != Responses {
			t.Errorf("wrong profile %q: %+v", c.name, p)
		}
		for _, e := range []string{"", "low", "medium", "high", "xhigh"} {
			if p.Effort(e) != e {
				t.Errorf("changed %q for %s", e, c.name)
			}
		}
	}
}
