// Package view encodes bounded read-only data views for ihtml chat and
// workspace hosts. A view has no executable markup, navigation or action.
package view

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"unicode/utf8"
)

const (
	MaxBytes   = 24 << 10
	MaxRows    = 160
	MaxColumns = 8
)

// Table is the version 1 data view. Bars is a zero-based numeric column,
// with zero reserved for labels. Leave Bars zero for a plain interactive
// table. Summary is an optional list of up to three label/value pairs.
type Table struct {
	Title   string      `json:"title"`
	Summary [][2]string `json:"summary,omitempty"`
	Columns []string    `json:"columns"`
	Rows    [][]any     `json:"rows"`
	Bars    int         `json:"bars,omitempty"`
}

func label(value string, maxLen int) bool {
	return strings.TrimSpace(value) != "" && utf8.ValidString(value) && utf8.RuneCountInString(value) <= maxLen
}

func validCell(v any, numeric bool) bool {
	switch x := v.(type) {
	case string:
		return !numeric && utf8.ValidString(x) && utf8.RuneCountInString(x) <= 240
	case bool, nil:
		return !numeric
	case int, int8, int16, int32, int64, uint, uint8, uint16, uint32, uint64, float32, float64, json.Number:
		raw, err := json.Marshal(x)
		if err != nil {
			return false
		}
		n, err := strconv.ParseFloat(string(raw), 64)
		return err == nil && math.Abs(n) <= 1<<53-1
	}
	return false
}

// JSON returns the validated wire document and never includes data values in
// errors. If the result is too large, narrow the source query before retrying.
func (t Table) JSON() ([]byte, error) {
	if !label(t.Title, 80) || len(t.Summary) > 3 || len(t.Columns) < 1 || len(t.Columns) > MaxColumns || len(t.Rows) < 1 || len(t.Rows) > MaxRows || t.Bars < 0 || t.Bars >= len(t.Columns) {
		return nil, errors.New("view: invalid title, dimensions or bar column")
	}
	for _, metric := range t.Summary {
		if !label(metric[0], 40) || !label(metric[1], 80) {
			return nil, errors.New("view: invalid summary")
		}
	}
	seen := map[string]bool{}
	for _, col := range t.Columns {
		name := strings.TrimSpace(col)
		if !label(col, 40) || seen[name] {
			return nil, errors.New("view: invalid or duplicate column")
		}
		seen[name] = true
	}
	for i, row := range t.Rows {
		if len(row) != len(t.Columns) {
			return nil, fmt.Errorf("view: row %d has the wrong width", i)
		}
		for j, cell := range row {
			if !validCell(cell, j > 0 && j == t.Bars) {
				return nil, fmt.Errorf("view: invalid cell at row %d column %d", i, j)
			}
		}
	}
	raw, err := json.Marshal(struct {
		Version int `json:"v"`
		Table
	}{1, t})
	if err != nil || len(raw) > MaxBytes {
		return nil, errors.New("view: invalid or oversized data")
	}
	return raw, nil
}

// Markdown wraps a view for a Markdown assistant message. json.Marshal
// escapes newlines in strings, so a cell cannot close the fence.
func (t Table) Markdown() (string, error) {
	raw, err := t.JSON()
	if err != nil {
		return "", err
	}
	return "```ihtml-view\n" + string(raw) + "\n```", nil
}

// HTML uses JSON's default HTML escaping and a fixed, inert code block.
func (t Table) HTML() (string, error) {
	raw, err := t.JSON()
	if err != nil {
		return "", err
	}
	return `<pre><code class="language-ihtml-view">` + string(raw) + `</code></pre>`, nil
}

const example = `{"v":1,"title":"本周处理情况","columns":["分组","已完成"],"rows":[["甲组",4],["乙组",7]],"bars":1}`

const rules = "仅在用户要求比较、报表或明细且有可核实数据时使用只读交互视图。保留一句文字结论和数据范围。格式示例中的数据不要沿用。第一列为标签，bars 可省略或指定数值列下标（从 1 开始）。最多 8 列、160 行、24 KiB，单元格只放短文本、数字、布尔或 null。不在视图中放操作、链接、代码、审批或未授权信息。写入和审批必须通过宿主工具。"

// Prompts are opt-in for channels that actually render this format.
const MarkdownPrompt = rules + "单独一段输出下列格式：\n```ihtml-view\n" + example + "\n```\n"
const HTMLPrompt = rules + "单独输出顶层 HTML，单元格里的特殊字符按 HTML 转义。示例：\n" + `<pre><code class="language-ihtml-view">` + example + "</code></pre>\n"
