package jsonsize

import (
	"encoding/json"
	"strings"
	"testing"
)

func FuzzString(f *testing.F) {
	for _, input := range []string{"", "abc 中文 🕊", "\x00\x01\n\t\b\f\r\u2028\u2029\xff\xfd", "\\\"<>&", strings.Repeat("x", 1024)} {
		f.Add(input)
	}
	f.Fuzz(func(t *testing.T, input string) {
		b, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		want := int64(len(b))
		if n, ok := String(input, want); !ok || n != want {
			t.Fatalf("got %d, %t, want %d", n, ok, want)
		}
		if _, ok := String(input, want-1); ok {
			t.Fatalf("accepted %d bytes in a %d-byte budget", want, want-1)
		}
	})
}
