package renderers

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha512"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/nyactl/lantern/internal/catalog"
	"github.com/nyactl/lantern/internal/configuration"
)

var mermaid = catalog.Renderer{Identifier: "mermaid", Package: "mermaid", Entry: "dist/mermaid.esm.min.mjs"}

func archive(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var packed bytes.Buffer
	compressed := gzip.NewWriter(&packed)
	writer := tar.NewWriter(compressed)
	for name, content := range files {
		header := &tar.Header{Name: name, Mode: 0o644, Size: int64(len(content)), Typeflag: tar.TypeReg}
		if strings.HasPrefix(content, "->") {
			header = &tar.Header{Name: name, Typeflag: tar.TypeSymlink, Linkname: content[2:]}
			content = ""
		}
		if err := writer.WriteHeader(header); err != nil {
			t.Fatal(err)
		}
		if _, err := io.WriteString(writer, content); err != nil {
			t.Fatal(err)
		}
	}
	writer.Close()
	compressed.Close()
	return packed.Bytes()
}

// registry serves one package version the way the npm registry does.
func registry(t *testing.T, version string, tarball []byte, integrity string) *httptest.Server {
	t.Helper()
	if integrity == "" {
		digest := sha512.Sum512(tarball)
		integrity = "sha512-" + base64.StdEncoding.EncodeToString(digest[:])
	}
	var server *httptest.Server
	server = httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		switch request.URL.Path {
		case "/mermaid/" + version, "/mermaid/latest":
			json.NewEncoder(writer).Encode(map[string]any{
				"version": version,
				"dist":    map[string]string{"tarball": server.URL + "/tarball", "integrity": integrity},
			})
		case "/tarball":
			writer.Write(tarball)
		default:
			http.NotFound(writer, request)
		}
	}))
	t.Cleanup(server.Close)
	return server
}

func TestDownloadUnpacksAVerifiedPackage(t *testing.T) {
	tarball := archive(t, map[string]string{
		"package/dist/mermaid.esm.min.mjs": "export default {}",
		"package/package.json":             "{}",
	})
	cache := Cache{Directory: t.TempDir(), RegistryURL: registry(t, "13.0.0", tarball, "").URL}

	version, err := cache.Download(context.Background(), mermaid, "latest")
	if err != nil || version != "13.0.0" {
		t.Fatalf("Download = %q, %v", version, err)
	}
	content, err := os.ReadFile(filepath.Join(cache.Directory, "mermaid", "13.0.0", "dist", "mermaid.esm.min.mjs"))
	if err != nil || string(content) != "export default {}" {
		t.Errorf("entry = %q, %v", content, err)
	}
	if entries, _ := os.ReadDir(filepath.Join(cache.Directory, "mermaid")); len(entries) != 1 {
		t.Errorf("staging directories left behind: %v", entries)
	}
	if resolved, err := cache.Resolve("mermaid", "latest"); err != nil || resolved != "13.0.0" {
		t.Errorf("Resolve latest = %q, %v", resolved, err)
	}
}

func TestDownloadRefusesAWrongChecksum(t *testing.T) {
	tarball := archive(t, map[string]string{"package/dist/mermaid.esm.min.mjs": "export default {}"})
	wrong := "sha512-" + base64.StdEncoding.EncodeToString(make([]byte, sha512.Size))
	cache := Cache{Directory: t.TempDir(), RegistryURL: registry(t, "13.0.0", tarball, wrong).URL}

	if _, err := cache.Download(context.Background(), mermaid, "13.0.0"); err == nil || !strings.Contains(err.Error(), "checksum") {
		t.Errorf("err = %v", err)
	}
	if versions := cache.Versions("mermaid"); len(versions) != 0 {
		t.Errorf("a package that failed verification is in the cache: %v", versions)
	}
}

func TestDownloadKeepsArchiveEntriesInsideTheCache(t *testing.T) {
	tarball := archive(t, map[string]string{
		"package/dist/mermaid.esm.min.mjs": "export default {}",
		"package/../../escaped.txt":        "outside",
		"package/link":                     "->/etc/passwd",
		"top-level-file":                   "ignored",
	})
	directory := t.TempDir()
	cache := Cache{Directory: filepath.Join(directory, "cache"), RegistryURL: registry(t, "1.0.0", tarball, "").URL}
	if _, err := cache.Download(context.Background(), mermaid, "1.0.0"); err != nil {
		t.Fatal(err)
	}
	var found []string
	filepath.WalkDir(directory, func(path string, entry os.DirEntry, _ error) error {
		if !entry.IsDir() {
			relative, _ := filepath.Rel(directory, path)
			found = append(found, filepath.ToSlash(relative))
		}
		return nil
	})
	if !slices.Equal(found, []string{"cache/mermaid/1.0.0/dist/mermaid.esm.min.mjs"}) {
		t.Errorf("files written: %v", found)
	}
}

func TestDownloadRefusesAPackageWithoutTheEntryFile(t *testing.T) {
	tarball := archive(t, map[string]string{"package/readme.md": "nothing to load"})
	cache := Cache{Directory: t.TempDir(), RegistryURL: registry(t, "1.0.0", tarball, "").URL}
	if _, err := cache.Download(context.Background(), mermaid, "1.0.0"); err == nil {
		t.Error("accepted")
	}
}

func TestVersionsAreSortedNewestFirst(t *testing.T) {
	cache := Cache{Directory: t.TempDir()}
	for _, version := range []string{"9.4.3", "12.4.1", "10.9.1", "13.0.0-rc.1", "13.0.0"} {
		if err := os.MkdirAll(filepath.Join(cache.Directory, "mermaid", version), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	want := []string{"13.0.0", "13.0.0-rc.1", "12.4.1", "10.9.1", "9.4.3"}
	if got := cache.Versions("mermaid"); !slices.Equal(got, want) {
		t.Errorf("Versions = %v, want %v", got, want)
	}
	if _, err := cache.Resolve("mermaid", "11.0.0"); !errors.Is(err, ErrNotCached) || !strings.Contains(err.Error(), "lantern update mermaid 11.0.0") {
		t.Errorf("err = %v", err)
	}
}

func TestRenderThroughKroki(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		source, _ := io.ReadAll(request.Body)
		if request.Method != http.MethodPost || request.URL.Path != "/d2/svg" {
			http.NotFound(writer, request)
			return
		}
		if strings.Contains(string(source), "broken") {
			http.Error(writer, "Error 400: Syntax Error? (line: 2)", http.StatusBadRequest)
			return
		}
		io.WriteString(writer, "<svg>"+string(source)+"</svg>")
	}))
	defer server.Close()
	configured := configuration.Renderer{Source: configuration.SourceServer, URL: server.URL + "/", ServerProtocol: configuration.ServerProtocolKroki}

	rendering, err := Render(context.Background(), server.Client(), configured, "d2", "a -> b")
	if err != nil || rendering.Markup != "<svg>a -> b</svg>" || rendering.Failure != nil {
		t.Errorf("rendering = %+v, %v", rendering, err)
	}
	rendering, err = Render(context.Background(), server.Client(), configured, "d2", "a\nbroken")
	if err != nil || rendering.Failure == nil || rendering.Failure.Line != 2 {
		t.Errorf("rendering = %+v, %v", rendering, err)
	}
	if _, err := Render(context.Background(), server.Client(), configured, "unknown", "x"); err == nil {
		t.Error("a server error is reported as a picture")
	}
}

func TestRenderThroughAPlantUMLServer(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.URL.Path != "/svg/~h"+"407374617274756d6c" {
			writer.Header().Set("X-PlantUML-Diagram-Error", "Syntax Error?")
			writer.Header().Set("X-PlantUML-Diagram-Error-Line", "3")
			writer.WriteHeader(http.StatusBadRequest)
			return
		}
		io.WriteString(writer, "<svg/>")
	}))
	defer server.Close()
	configured := configuration.Renderer{Source: configuration.SourceServer, URL: server.URL, ServerProtocol: configuration.ServerProtocolPlantUML}

	rendering, err := Render(context.Background(), server.Client(), configured, "plantuml", "@startuml")
	if err != nil || rendering.Markup != "<svg/>" {
		t.Errorf("rendering = %+v, %v", rendering, err)
	}
	rendering, err = Render(context.Background(), server.Client(), configured, "plantuml", "nonsense")
	if err != nil || rendering.Failure == nil || rendering.Failure.Line != 3 || rendering.Failure.Message != "Syntax Error?" {
		t.Errorf("rendering = %+v, %v", rendering, err)
	}
}
