package einoengine

import (
	"bytes"
	"encoding/json"
	"io"
	"strconv"
	"strings"
)

// canonicalEffectArgs is only for comparing operations. Keep the original
// bytes for the handler and for inputs that aren't a single JSON value.
func canonicalEffectArgs(raw []byte) []byte {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var value any
	if dec.Decode(&value) != nil || dec.Decode(new(any)) != io.EOF {
		return raw
	}
	out, err := json.Marshal(normalizeEffectNumbers(value))
	if err != nil {
		return raw
	}
	return out
}

func normalizeEffectNumbers(value any) any {
	switch v := value.(type) {
	case json.Number:
		return canonicalEffectNumber(v)
	case []any:
		for i, item := range v {
			v[i] = normalizeEffectNumbers(item)
		}
	case map[string]any:
		for k, item := range v {
			v[k] = normalizeEffectNumbers(item)
		}
	}
	return value
}

// Equal spellings such as 1, 1.0 and 1e0 must still share a receipt.
// Work in decimal so adjacent integer IDs never round to the same float64.
func canonicalEffectNumber(n json.Number) json.Number {
	s := n.String()
	sign := ""
	if strings.HasPrefix(s, "-") {
		sign, s = "-", s[1:]
	}
	if len(s) <= 21 && !strings.ContainsAny(s, ".eE") {
		return n
	}
	var exponent int64
	if i := strings.IndexAny(s, "eE"); i >= 0 {
		e, err := strconv.ParseInt(s[i+1:], 10, 32)
		if err != nil {
			return n // retain an out-of-range exponent verbatim
		}
		exponent, s = e, s[:i]
	}
	whole, fraction, _ := strings.Cut(s, ".")
	digits := strings.TrimLeft(whole+fraction, "0")
	if digits == "" {
		return json.Number(sign + "0")
	}
	point := int64(len(digits)-len(fraction)) + exponent
	digits = strings.TrimRight(digits, "0")

	// Match encoding/json's decimal range. Outside it, keep the exponent
	// compact so the amount of padding is bounded regardless of the input.
	switch {
	case point <= -6 || point > 21:
		if len(digits) > 1 {
			digits = digits[:1] + "." + digits[1:]
		}
		e := strconv.FormatInt(point-1, 10)
		if point > 0 {
			e = "+" + e
		}
		return json.Number(sign + digits + "e" + e)
	case point <= 0:
		return json.Number(sign + "0." + strings.Repeat("0", int(-point)) + digits)
	case point < int64(len(digits)):
		return json.Number(sign + digits[:point] + "." + digits[point:])
	default:
		return json.Number(sign + digits + strings.Repeat("0", int(point)-len(digits)))
	}
}
