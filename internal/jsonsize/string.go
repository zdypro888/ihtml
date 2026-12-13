// Package jsonsize counts wire bytes without materializing an escaped string.
package jsonsize

import (
	"encoding/json"
	"unicode/utf8"
)

// ChatEnvelopeBytes is reserved for the fixed fields in a chat frame by
// both the WebSocket preflight and the background snapshot accumulator.
const ChatEnvelopeBytes = 2048

// The JSON implementations differ in whether malformed bytes become a
// literal replacement character or a six-byte escape.
var replacementBytes = func() int64 {
	b, _ := json.Marshal("\xff")
	return int64(len(b) - 2)
}()

// String returns the size of json.Marshal(value), quotes included. Stop once
// the result cannot fit, even for a very large untrusted input.
func String(value string, limit int64) (int64, bool) {
	if limit < 2 || int64(len(value)) > limit-2 {
		return 0, false
	}
	total := int64(2)
	for index := 0; index < len(value); {
		char := value[index]
		if char < utf8.RuneSelf {
			switch char {
			case '\\', '"', '\b', '\f', '\n', '\r', '\t':
				total += 2
			case '<', '>', '&':
				total += 6
			default:
				if char < 0x20 {
					total += 6
				} else {
					total++
				}
			}
			index++
		} else {
			r, size := utf8.DecodeRuneInString(value[index:])
			if r == utf8.RuneError && size == 1 {
				total += replacementBytes
			} else if r == '\u2028' || r == '\u2029' {
				total += 6
			} else {
				total += int64(size)
			}
			index += size
		}
		if total > limit {
			return 0, false
		}
	}
	return total, true
}
