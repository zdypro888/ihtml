package ihtml

import (
	"bytes"
	"compress/gzip"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/zdypro888/ihtml/internal/release"
)

// UIVersion identifies this set of full and incremental assets. Hosts can
// include it in their own module hash and in the asset query string.
const UIVersion = release.Version

// UIAssets serves only the trusted SDK scripts and styles. Hosts embedding
// mountChat can reuse the UI without installing a workspace or its write APIs.
// Mount behind the host's own authentication if desired.
func UIAssets() http.Handler { return uiAssetsHandler() }

var uiAssetsHandler = sync.OnceValue(func() http.Handler {
	mux := http.NewServeMux()
	registerUIAssets(mux)
	// Do not expose a mutable process-wide mux to callers.
	return http.HandlerFunc(mux.ServeHTTP)
})

// Only static, embedded bytes are shared. The page, title, access policy and
// all business handlers still belong to the individual Handler.
var uiAssets = sync.OnceValue(func() map[string]http.HandlerFunc {
	const js = "text/javascript; charset=utf-8"
	const css = "text/css; charset=utf-8"
	return map[string]http.HandlerFunc{
		"GET /ihtml.js":            uiAsset(js, "web/ihtml-lib.js", "web/ihtml-view.js", "web/ihtml-workspace.js", "web/ihtml.js"),
		"GET /ihtml.css":           uiAsset(css, "web/ihtml.css", "web/ihtml-workspace.css"),
		"GET /ihtml-chat.js":       uiAsset(js, "web/ihtml-lib.js", "web/ihtml-view.js", "web/ihtml.js"),
		"GET /ihtml-chat.css":      uiAsset(css, "web/ihtml.css"),
		"GET /ihtml-workspace.js":  uiAsset(js, "web/ihtml-workspace.js"),
		"GET /ihtml-workspace.css": uiAsset(css, "web/ihtml-workspace.css"),
		"GET /ihtml-push-sw.js":    uiAsset(js, "web/ihtml-push-sw.js"),
	}
})

func registerUIAssets(mux *http.ServeMux) {
	for pattern, serve := range uiAssets() {
		mux.HandleFunc(pattern, serve)
	}
}

func uiAsset(contentType string, paths ...string) http.HandlerFunc {
	var plain []byte
	for _, name := range paths {
		body, err := webFS.ReadFile(name)
		if err != nil {
			panic(fmt.Sprintf("ihtml: embedded asset %s missing: %v", name, err))
		}
		if len(paths) == 1 {
			plain = body
		} else {
			plain = append(plain, body...)
			if strings.HasPrefix(contentType, "text/javascript") {
				plain = append(plain, "\n;\n"...)
			} else {
				plain = append(plain, '\n')
			}
		}
	}
	tag := etagOf(plain)
	compressed := sync.OnceValues(func() ([]byte, string) {
		var buf bytes.Buffer
		z := gzip.NewWriter(&buf)
		_, _ = z.Write(plain) // bytes.Buffer.Write cannot fail.
		_ = z.Close()
		return buf.Bytes(), etagOf(buf.Bytes())
	})
	return func(w http.ResponseWriter, r *http.Request) {
		body, etag := plain, tag
		w.Header().Add("Vary", "Accept-Encoding")
		if w.Header().Get("Content-Encoding") == "" && acceptsGzip(r.Header.Values("Accept-Encoding")) {
			body, etag = compressed()
			// Encoded ranges address the compressed bytes. A multipart body
			// would also contain uncompressed MIME separators, so serve the
			// complete representation instead of labeling those as gzip.
			if strings.Contains(r.Header.Get("Range"), ",") {
				r = r.Clone(r.Context())
				r.Header.Del("Range")
			}
			w = gzipAssetWriter{w}
		}
		serveUIContent(w, r, contentType, etag, body)
	}
}

// ServeContent can determine the exact length of the precompressed reader.
// Set the coding only for an actual asset body, never for 304/412/416 replies.
type gzipAssetWriter struct{ http.ResponseWriter }

func (w gzipAssetWriter) WriteHeader(code int) {
	if code == http.StatusOK || code == http.StatusPartialContent {
		w.Header().Set("Content-Encoding", "gzip")
	}
	w.ResponseWriter.WriteHeader(code)
}

// Prefer a coding only when the client accepts it. Explicit directives win
// over wildcards, including gzip;q=0. Unknown codings are never selected.
func acceptsGzip(headers []string) bool {
	gzipQ, starQ, identityQ := -1.0, -1.0, 0.0
	for _, header := range headers {
		for part := range strings.SplitSeq(header, ",") {
			coding, parameter, rated := strings.Cut(part, ";")
			q := 1.0
			if rated {
				name, value, _ := strings.Cut(parameter, "=")
				n, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
				if !strings.EqualFold(strings.TrimSpace(name), "q") || err != nil || !(n >= 0 && n <= 1) {
					n = 0
				}
				q = n
			}
			switch strings.ToLower(strings.TrimSpace(coding)) {
			case "gzip", "x-gzip":
				gzipQ = q
			case "*":
				starQ = q
			case "identity":
				identityQ = q
			}
		}
	}
	if gzipQ < 0 {
		gzipQ = starQ
	}
	return gzipQ > 0 && gzipQ >= identityQ
}

func serveUIContent(w http.ResponseWriter, r *http.Request, contentType, etag string, body []byte) {
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("ETag", etag)
	// Independent seek position per request. ServeContent handles conditional
	// requests (including weak / list ETags), HEAD, and byte ranges.
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(body))
}
