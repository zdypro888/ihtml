package view

import (
	"encoding/json"
	"math"
	"strings"
	"testing"
)

func TestReadOnlyViews(t *testing.T) {
	sample := Table{Title: "本周", Summary: [][2]string{{"数量", "12"}}, Columns: []string{"类别", "数量", "到期"}, Rows: [][]any{{"A</code></pre><b>test\n```", 12, true}, {"B", json.Number("-1.5"), nil}}, Bars: 1}
	data, err := sample.JSON()
	if err != nil || !json.Valid(data) || !strings.HasPrefix(string(data), `{"v":1,`) {
		t.Fatalf("data=%s err=%v", data, err)
	}
	html, err := sample.HTML()
	if err != nil || strings.Contains(html, "<b>") || strings.Count(html, "</code>") != 1 {
		t.Fatal("unsafe HTML")
	}
	md, err := sample.Markdown()
	if err != nil || strings.Count(md, "\n") != 2 || !strings.HasPrefix(md, "```ihtml-view\n") {
		t.Fatal("bad markdown")
	}
	for _, bad := range []Table{
		{}, {Title: "x", Columns: []string{"a", " a"}, Rows: sample.Rows},
		{Title: "x", Columns: []string{"a"}, Rows: [][]any{{1, 2}}},
		{Title: "x", Columns: []string{"a"}, Rows: [][]any{{1}}, Bars: 1},
		{Title: "x", Columns: []string{"a", "b"}, Rows: [][]any{{1, "12"}}, Bars: 1},
		{Title: "x", Columns: []string{"a"}, Rows: [][]any{{map[string]string{"action": "approve"}}}},
		{Title: "x", Columns: []string{"a"}, Rows: [][]any{{math.NaN()}}},
		{Title: "x", Columns: []string{"a"}, Rows: [][]any{{uint64(1 << 53)}}},
		{Title: "x", Columns: []string{"a"}, Rows: make([][]any, MaxRows+1)},
	} {
		if md, err := bad.Markdown(); err == nil || md != "" {
			t.Fatalf("accepted %+v", bad)
		}
	}
	large := Table{Title: "x", Columns: []string{"a"}}
	for range MaxRows {
		large.Rows = append(large.Rows, []any{strings.Repeat("汉", 100)})
	}
	if _, err := large.HTML(); err == nil {
		t.Error("accepted over budget")
	}
}
