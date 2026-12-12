package history

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func repository(t *testing.T) string {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	directory := t.TempDir()
	run := func(arguments ...string) {
		t.Helper()
		command := exec.Command("git", append([]string{"-C", directory, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"}, arguments...)...)
		if output, err := command.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", arguments, err, output)
		}
	}
	path := filepath.Join(directory, "note.md")
	run("init", "--quiet")
	for index, content := range []string{"first\n", "first\nsecond\n"} {
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
		run("add", "note.md")
		run("commit", "--quiet", "-m", []string{"add note", "extend note"}[index])
	}
	return path
}

func TestRevisionsAndContent(t *testing.T) {
	path := repository(t)
	revisions, err := Revisions(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	if len(revisions) != 2 || revisions[0].Subject != "extend note" || revisions[1].Subject != "add note" {
		t.Fatalf("revisions = %+v", revisions)
	}
	for revision, want := range map[string]string{
		"HEAD":            "first\nsecond\n",
		"HEAD~1":          "first\n",
		revisions[1].Hash: "first\n",
	} {
		if content, err := Content(context.Background(), path, revision); err != nil || content != want {
			t.Errorf("Content(%s) = %q, %v", revision, content, err)
		}
	}
}

func TestContentRefusesWhatIsNotARevision(t *testing.T) {
	path := repository(t)
	for _, revision := range []string{"", "--output=/tmp/x", "HEAD:../other", "HEAD..main", "a b"} {
		if _, err := Content(context.Background(), path, revision); err == nil {
			t.Errorf("Content(%q) succeeded", revision)
		}
	}
	if _, err := Content(context.Background(), path, "0000000"); !errors.Is(err, ErrUnknownRevision) {
		t.Errorf("err = %v", err)
	}
}

func TestOutsideARepository(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	path := filepath.Join(t.TempDir(), "note.md")
	if err := os.WriteFile(path, []byte("text\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GIT_CEILING_DIRECTORIES", filepath.Dir(filepath.Dir(path)))
	if _, err := Revisions(context.Background(), path); !errors.Is(err, ErrNoRepository) {
		t.Errorf("Revisions err = %v", err)
	}
	if _, err := Content(context.Background(), path, "HEAD"); !errors.Is(err, ErrNoRepository) {
		t.Errorf("Content err = %v", err)
	}
}
