package ihtml

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
)

func TestReleaseTagMatchesAssets(t *testing.T) {
	if tag := os.Getenv("IHTML_RELEASE_TAG"); tag != "" && tag != "v"+UIVersion {
		t.Fatalf("tag %q does not match implementation version v%s", tag, UIVersion)
	}
}

func TestUIAssetsHTTP(t *testing.T) {
	h := UIAssets()
	for _, path := range []string{"/ihtml.js", "/ihtml.css", "/ihtml-chat.js", "/ihtml-chat.css", "/ihtml-workspace.js", "/ihtml-workspace.css", "/ihtml-push-sw.js"} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
		if w.Code != 200 || w.Header().Get("ETag") == "" || w.Header().Get("Cache-Control") != "no-cache" || w.Body.Len() == 0 {
			t.Fatalf("asset %s: %d", path, w.Code)
		}
		r := httptest.NewRequest(http.MethodGet, path, nil)
		r.Header.Set("If-None-Match", w.Header().Get("ETag"))
		cached := httptest.NewRecorder()
		h.ServeHTTP(cached, r)
		if cached.Code != 304 || cached.Body.Len() != 0 {
			t.Fatal("asset cache contract")
		}
	}
	for _, path := range []string{"/", "/api/config", "/api/items", "/api/chat/ws"} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodPut, path, strings.NewReader(`{}`)))
		if w.Code != 404 {
			t.Fatalf("assets exposed service API %s: %d", path, w.Code)
		}
	}
}

func BenchmarkUIAssets(b *testing.B) {
	b.ReportAllocs()
	for b.Loop() {
		_ = UIAssets()
	}
}

func TestUIAssetsRepresentations(t *testing.T) {
	h := UIAssets()
	if _, ok := h.(*http.ServeMux); ok {
		t.Fatal("standalone handler exposes a shared mutable router")
	}
	for _, path := range []string{"/ihtml.js", "/ihtml.css", "/ihtml-chat.js", "/ihtml-chat.css", "/ihtml-workspace.js", "/ihtml-workspace.css", "/ihtml-push-sw.js"} {
		t.Run(path[1:], func(t *testing.T) {
			t.Parallel()
			request := func(method, accept, match string) *httptest.ResponseRecorder {
				req := httptest.NewRequest(method, path, nil)
				req.Header.Set("Accept-Encoding", accept)
				if match != "" {
					req.Header.Set("If-None-Match", match)
				}
				out := httptest.NewRecorder()
				h.ServeHTTP(out, req)
				return out
			}
			raw := request("GET", "", "")
			plainTag := raw.Header().Get("ETag")
			zipped := request("GET", "br, gzip", plainTag)
			zipTag := zipped.Header().Get("ETag")
			if zipped.Code != 200 || zipped.Header().Get("Content-Encoding") != "gzip" || zipTag == "" || zipTag == plainTag {
				t.Fatalf("incorrect variant: %d %+v", zipped.Code, zipped.Header())
			}
			if zipped.Body.Len() >= raw.Body.Len() || zipped.Header().Get("Content-Length") != strconv.Itoa(zipped.Body.Len()) {
				t.Fatal("compressed response is not smaller or has incorrect length")
			}
			t.Logf("raw %d, gzip %d", raw.Body.Len(), zipped.Body.Len())
			reader, err := gzip.NewReader(zipped.Body)
			if err != nil {
				t.Fatal(err)
			}
			defer reader.Close()
			decoded, err := io.ReadAll(reader)
			if err != nil || !bytes.Equal(decoded, raw.Body.Bytes()) {
				t.Fatalf("changed asset after decompression: %v", err)
			}
			for _, accept := range []string{"", "gzip"} {
				tag := plainTag
				if accept != "" {
					tag = zipTag
				}
				head := request("HEAD", accept, "")
				if head.Body.Len() != 0 || head.Header().Get("ETag") != tag || head.Header().Get("Content-Length") == "" {
					t.Fatal("HEAD did not match GET metadata")
				}
				for _, match := range []string{"*", tag, `"other", W/` + tag} {
					cached := request("GET", accept, match)
					if cached.Code != 304 || cached.Body.Len() != 0 || cached.Header().Get("Vary") != "Accept-Encoding" ||
						cached.Header().Get("ETag") != tag || cached.Header().Get("Cache-Control") != "no-cache" {
						t.Fatalf("incorrect 304 metadata for %q, got %d %+v", match, cached.Code, cached.Header())
					}
				}
			}
			if got := request("GET", "gzip;q=0, *", zipTag); got.Header().Get("ETag") != plainTag || got.Code != 200 {
				t.Fatal("gzip variant leaked into identity request")
			}
		})
	}
}

func TestUIAssetEncoding(t *testing.T) {
	for _, tc := range []struct {
		header string
		want   bool
	}{
		{"", false}, {"br, deflate", false}, {"notgzip", false}, {"GZip", true}, {"gzip;q=0", false},
		{"br, *;q=0.5", true}, {"*;q=1, gzip;q=0.0", false}, {"gzip;q=0.1, identity;q=1", false},
		{"gzip;q=oops", false}, {"gzip;q=NaN", false}, {"gzip; q=0.8", true}, {"gzip; q=1.1", false},
	} {
		if got := acceptsGzip([]string{tc.header}); got != tc.want {
			t.Errorf("%q got %v", tc.header, got)
		}
	}
}

func TestEncodedAssetsServeOnlyValidRepresentations(t *testing.T) {
	h := UIAssets()
	get := func(byteRange, precondition string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodGet, "/ihtml.css", nil)
		r.Header.Add("Accept-Encoding", "br")
		r.Header.Add("Accept-Encoding", "gzip")
		r.Header.Set("Range", byteRange)
		r.Header.Set("If-Match", precondition)
		out := httptest.NewRecorder()
		h.ServeHTTP(out, r)
		return out
	}
	body := get("", "")
	tag := body.Header().Get("ETag")
	part := get("bytes=20-29", tag)
	if part.Code != 206 || part.Header().Get("Content-Encoding") != "gzip" || part.Header().Get("Content-Length") != "10" || !bytes.Equal(part.Body.Bytes(), body.Body.Bytes()[20:30]) {
		t.Fatal("invalid compressed byte range", part.Code, part.Header())
	}
	multi := get("bytes=20-29,40-49", tag)
	if multi.Code != 200 || !bytes.Equal(multi.Body.Bytes(), body.Body.Bytes()) {
		t.Fatal("multipart framing labeled as compressed")
	}
	for _, test := range []struct {
		status int
		reply  *httptest.ResponseRecorder
	}{
		{412, get("", `"other"`)}, {416, get("bytes=999999-", tag)},
	} {
		header := test.reply.Header()
		if test.reply.Code != test.status || header.Get("Content-Encoding") != "" || header.Get("Content-Length") == body.Header().Get("Content-Length") {
			t.Fatal("encoded asset headers leaked to error", test.reply.Code, header)
		}
	}
}

func TestChatAssetsExcludeEditorsAndSupportIncrementalWorkspace(t *testing.T) {
	fetch := func(path, encoding string) string {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, path, nil)
		r.Header.Set("Accept-Encoding", encoding)
		w := httptest.NewRecorder()
		UIAssets().ServeHTTP(w, r)
		if w.Code != 200 {
			t.Fatal(path, w.Code)
		}
		return w.Body.String()
	}
	for _, ext := range []string{".js", ".css"} {
		main := "/ihtml" + ext
		lite := "/ihtml-chat" + ext
		workspace := "/ihtml-workspace" + ext
		module := fetch(workspace, "identity")
		full := fetch(main, "identity")
		if !strings.Contains(full, module) || strings.Contains(fetch(lite, "identity"), module) {
			t.Fatalf("unexpected module composition: %s", ext)
		}
		for _, encoding := range []string{"identity", "gzip"} {
			size := len(fetch(lite, encoding))
			total := len(fetch(main, encoding))
			if size*4 >= total*3 {
				t.Errorf("chat %s %s too large: %d/%d", ext, encoding, size, total)
			}
		}
	}
	if !strings.Contains(fetch("/ihtml-chat.js", "identity"), "const runtimeVersion = '"+UIVersion+"'") {
		t.Fatal("UIVersion must match the version exposed by the runtime")
	}
	for _, needle := range []string{"const templateStudio =", "const itemEditor =", "new EventSource(", "function activateScripts("} {
		if strings.Contains(fetch("/ihtml-chat.js", "identity"), needle) {
			t.Errorf("workspace in chat: %s", needle)
		}
	}
}
