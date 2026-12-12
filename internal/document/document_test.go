package document

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/nyactl/lantern/internal/protocol"
)

func TestKind(t *testing.T) {
	for path, want := range map[string]protocol.DocumentKind{
		"notes.md":       protocol.KindMarkdown,
		"README.MD":      protocol.KindMarkdown,
		"a/b.markdown":   protocol.KindMarkdown,
		"main.go":        protocol.KindText,
		"Makefile":       protocol.KindText,
		"archive.md.bak": protocol.KindText,
	} {
		if got := Kind(path); got != want {
			t.Errorf("Kind(%q) = %q, want %q", path, got, want)
		}
	}
}

func TestWriteThenReadIsByteExact(t *testing.T) {
	path := filepath.Join(t.TempDir(), "file.md")
	text := "\xef\xbb\xbfline one\r\nline two  \n\ttab\nno final newline"
	if err := os.WriteFile(path, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Write(path, text); err != nil {
		t.Fatal(err)
	}
	got, err := Read(path)
	if err != nil || got != text {
		t.Fatalf("Read = %q, %v", got, err)
	}
	information, _ := os.Stat(path)
	if information.Mode().Perm() != 0o600 {
		t.Errorf("permissions changed to %v", information.Mode().Perm())
	}
	entries, _ := os.ReadDir(filepath.Dir(path))
	if len(entries) != 1 {
		t.Errorf("temporary files left behind: %v", entries)
	}
}

func TestReadMissingAndBinary(t *testing.T) {
	directory := t.TempDir()
	if text, err := Read(filepath.Join(directory, "missing.md")); err != nil || text != "" {
		t.Errorf("missing file: %q, %v", text, err)
	}
	binary := filepath.Join(directory, "binary")
	if err := os.WriteFile(binary, []byte{0xff, 0xfe, 0x00}, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := Read(binary); err == nil {
		t.Error("binary file accepted")
	}
}

func TestWatchReportsWritesAndReplacements(t *testing.T) {
	path := filepath.Join(t.TempDir(), "file.md")
	if err := os.WriteFile(path, []byte("one"), 0o644); err != nil {
		t.Fatal(err)
	}
	changes := make(chan struct{}, 10)
	stop, err := Watch(path, func() { changes <- struct{}{} })
	if err != nil {
		t.Fatal(err)
	}
	defer stop()

	expectChange := func(step string) {
		t.Helper()
		select {
		case <-changes:
		case <-time.After(5 * time.Second):
			t.Fatalf("no change reported after %s", step)
		}
	}
	if err := os.WriteFile(path, []byte("two"), 0o644); err != nil {
		t.Fatal(err)
	}
	expectChange("a direct write")
	if err := Write(path, "three"); err != nil {
		t.Fatal(err)
	}
	expectChange("a replacement by rename")
}
