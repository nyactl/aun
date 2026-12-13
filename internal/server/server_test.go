package server

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/nyactl/aun/internal/configuration"
	"github.com/nyactl/aun/internal/session"
)

type fixture struct {
	server    *Server
	directory string
	origin    string
}

func start(t *testing.T, adjust func(*configuration.Configuration)) fixture {
	t.Helper()
	directory := t.TempDir()
	path := filepath.Join(directory, "note.md")
	if err := os.WriteFile(path, []byte("# note\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	loaded := configuration.Default()
	loaded.Resolver.CacheDirectory = filepath.Join(directory, "cache")
	if adjust != nil {
		adjust(&loaded)
	}
	logger := slog.New(slog.DiscardHandler)
	opened, err := session.Open(path, loaded, logger)
	if err != nil {
		t.Fatal(err)
	}
	listening, err := Listen(Options{
		Configuration: loaded,
		Session:       opened,
		Assets: fstest.MapFS{
			"index.html":    {Data: []byte(`<!doctype html><html lang="en"><title>page</title>`)},
			"assets/app.js": {Data: []byte("export {}")},
		},
		Logger: logger,
	})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		if err := listening.Serve(ctx); err != nil {
			t.Error(err)
		}
	}()
	go func() { _ = opened.Run(ctx) }()
	t.Cleanup(func() {
		cancel()
		<-done
	})
	address, _ := url.Parse(listening.Address())
	return fixture{server: listening, directory: directory, origin: address.Scheme + "://" + address.Host}
}

func get(t *testing.T, client *http.Client, address string) (*http.Response, string) {
	t.Helper()
	response, err := client.Get(address)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, _ := io.ReadAll(response.Body)
	return response, string(body)
}

func signedIn(t *testing.T, fixture fixture) *http.Client {
	t.Helper()
	jar, _ := cookiejar.New(nil)
	client := &http.Client{Jar: jar}
	response, body := get(t, client, fixture.server.Address())
	if response.StatusCode != http.StatusOK || !strings.Contains(body, "<title>page</title>") {
		t.Fatalf("signing in: %d %q", response.StatusCode, body)
	}
	if response.Request.URL.RawQuery != "" {
		t.Errorf("the token stays in the address: %s", response.Request.URL)
	}
	return client
}

func TestListensOnLoopbackByDefault(t *testing.T) {
	fixture := start(t, nil)
	if !strings.HasPrefix(fixture.origin, "http://127.0.0.1:") {
		t.Errorf("origin = %s", fixture.origin)
	}
}

func TestPageNeedsTheToken(t *testing.T) {
	fixture := start(t, nil)
	for _, address := range []string{
		fixture.origin + "/",
		fixture.origin + "/?token=wrong",
		fixture.origin + "/api/socket",
		fixture.origin + "/files/picture.png",
	} {
		if response, _ := get(t, http.DefaultClient, address); response.StatusCode != http.StatusUnauthorized {
			t.Errorf("%s: status %d", address, response.StatusCode)
		}
	}
}

func TestTokenBecomesACookieScriptsCannotRead(t *testing.T) {
	fixture := start(t, nil)
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	response, _ := get(t, client, fixture.server.Address())
	if response.StatusCode != http.StatusSeeOther || response.Header.Get("Location") != "/" {
		t.Fatalf("status %d, location %q", response.StatusCode, response.Header.Get("Location"))
	}
	cookies := response.Cookies()
	if len(cookies) != 1 || !cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteStrictMode {
		t.Errorf("cookies = %+v", cookies)
	}
}

func TestPageCarriesTheChosenTheme(t *testing.T) {
	fixture := start(t, func(loaded *configuration.Configuration) { loaded.Editor.Theme = configuration.ThemeDark })
	client := signedIn(t, fixture)
	origin, _ := url.Parse(fixture.origin)
	for _, test := range []struct{ stored, want string }{
		{"", "dark"},
		{"light", "light"},
		{"auto", "auto"},
		{`"><script>`, "dark"},
	} {
		if test.stored != "" {
			client.Jar.SetCookies(origin, []*http.Cookie{{Name: themeCookie, Value: url.QueryEscape(test.stored), Path: "/"}})
		}
		_, body := get(t, client, fixture.origin+"/")
		if want := `<html data-theme-mode="` + test.want + `" lang="en">`; !strings.Contains(body, want) {
			t.Errorf("stored %q: page starts %q, want %s", test.stored, body, want)
		}
	}
}

func TestPageCarriesAStrictContentSecurityPolicy(t *testing.T) {
	fixture := start(t, nil)
	response, _ := get(t, signedIn(t, fixture), fixture.origin+"/")
	policy := response.Header.Get("Content-Security-Policy")
	for _, want := range []string{"script-src 'self' 'wasm-unsafe-eval';", "img-src 'self' data: blob:;", "connect-src 'self';"} {
		if !strings.Contains(policy, want) {
			t.Errorf("policy %q lacks %q", policy, want)
		}
	}
}

func TestPolicyOpensUpOnlyForWhatTheConfigurationAsks(t *testing.T) {
	fixture := start(t, func(loaded *configuration.Configuration) {
		renderer := loaded.Renderers["mermaid"]
		renderer.Source = configuration.SourceCDN
		loaded.Renderers["mermaid"] = renderer
		loaded.Editor.RemoteImages = true
	})
	response, _ := get(t, signedIn(t, fixture), fixture.origin+"/")
	policy := response.Header.Get("Content-Security-Policy")
	for _, want := range []string{"script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net;", "img-src 'self' data: blob: https: http:;"} {
		if !strings.Contains(policy, want) {
			t.Errorf("policy %q lacks %q", policy, want)
		}
	}
}

func TestForeignHostNamesAreRefused(t *testing.T) {
	fixture := start(t, nil)
	request, _ := http.NewRequest(http.MethodGet, fixture.server.Address(), nil)
	request.Host = "attacker.example"
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusForbidden {
		t.Errorf("status %d", response.StatusCode)
	}
}

func TestDocumentFilesServeOnlyImagesBelowTheDocument(t *testing.T) {
	fixture := start(t, nil)
	outside := t.TempDir()
	for path, content := range map[string]string{
		filepath.Join(fixture.directory, "picture.png"): "png",
		filepath.Join(fixture.directory, "secret.txt"):  "text",
		filepath.Join(outside, "outside.png"):           "outside",
	} {
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(filepath.Join(outside, "outside.png"), filepath.Join(fixture.directory, "link.png")); err != nil {
		t.Fatal(err)
	}
	client := signedIn(t, fixture)
	for path, want := range map[string]int{
		"/files/picture.png": http.StatusOK,
		"/files/secret.txt":  http.StatusNotFound,
		"/files/missing.png": http.StatusNotFound,
		"/files/link.png":    http.StatusNotFound,
		"/files/%2e%2e/" + filepath.Base(outside) + "/outside.png": http.StatusNotFound,
	} {
		if response, _ := get(t, client, fixture.origin+path); response.StatusCode != want {
			t.Errorf("%s: status %d, want %d", path, response.StatusCode, want)
		}
	}
}

func TestDiskContentIsTheFileAsItIsNow(t *testing.T) {
	fixture := start(t, nil)
	if response, _ := get(t, http.DefaultClient, fixture.origin+"/api/history/disk"); response.StatusCode != http.StatusUnauthorized {
		t.Errorf("without the token: status %d, want %d", response.StatusCode, http.StatusUnauthorized)
	}
	client := signedIn(t, fixture)
	if _, body := get(t, client, fixture.origin+"/api/history/disk"); !strings.Contains(body, `"content":"# note\n"`) {
		t.Errorf("body = %s", body)
	}
}
