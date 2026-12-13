package cli

import (
	"bufio"
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// run executes a command line with an empty configuration and returns the
// exit status and what went to the two outputs.
func run(t *testing.T, arguments ...string) (status int, output, errorOutput string) {
	t.Helper()
	t.Setenv("AUN_CONFIGURATION", filepath.Join(t.TempDir(), "none.toml"))
	var standard, failures strings.Builder
	status = Run(arguments, strings.NewReader(""), &standard, &failures)
	return status, standard.String(), failures.String()
}

func TestCommandLineMistakesExitWithTwoAndSayWhatIsWrong(t *testing.T) {
	for name, test := range map[string]struct {
		arguments []string
		want      string
	}{
		"no command":           {nil, "Usage:"},
		"unknown command":      {[]string{"show"}, `unknown command "show"`},
		"open without a file":  {[]string{"open"}, "exactly one FILE is needed"},
		"open with two files":  {[]string{"open", "one.md", "two.md"}, "exactly one FILE is needed"},
		"unknown option":       {[]string{"open", "--colour", "note.md"}, "flag provided but not defined"},
		"port that is no port": {[]string{"open", "--port", "http", "note.md"}, "not a port number"},
		"negative port":        {[]string{"open", "--port", "-1", "note.md"}, "not a port number"},
		"check without a path": {[]string{"check"}, "at least one PATH is needed"},
		"update without both":  {[]string{"update", "mermaid"}, "a RENDERER and a VERSION"},
		"update of a stranger": {[]string{"update", "d2", "1.0.0"}, `unknown renderer "d2"; the renderers are mermaid, plantuml, graphviz, math`},
	} {
		status, output, errorOutput := run(t, test.arguments...)
		if status != 2 {
			t.Errorf("%s: status %d, want 2", name, status)
		}
		if output != "" {
			t.Errorf("%s: standard output %q, want none", name, output)
		}
		if !strings.Contains(errorOutput, test.want) {
			t.Errorf("%s: error output %q, want it to contain %q", name, errorOutput, test.want)
		}
	}
}

func TestHelpGoesToStandardOutputAndSucceeds(t *testing.T) {
	for _, argument := range []string{"help", "--help", "-h"} {
		status, output, errorOutput := run(t, argument)
		if status != 0 || !strings.Contains(output, "aun open [options] FILE") || errorOutput != "" {
			t.Errorf("%s: status %d, output %q, error output %q", argument, status, output, errorOutput)
		}
	}
}

func TestCommandHelpListsTheOptionsWithoutInventedDefaults(t *testing.T) {
	status, _, errorOutput := run(t, "open", "--help")
	if status != 0 {
		t.Errorf("status %d, want 0", status)
	}
	for _, want := range []string{"Usage: aun open [options] FILE", "-port port", "-no-browser", "-bind-address address", "-configuration file"} {
		if !strings.Contains(errorOutput, want) {
			t.Errorf("the help lacks %q:\n%s", want, errorOutput)
		}
	}
	if strings.Contains(errorOutput, "(default -1)") {
		t.Errorf("the help names a default port nobody can use:\n%s", errorOutput)
	}
}

func TestVersionPrintsTheVersion(t *testing.T) {
	previous := Version
	Version = "1.2.3"
	t.Cleanup(func() { Version = previous })
	if status, output, _ := run(t, "version"); status != 0 || output != "1.2.3\n" {
		t.Errorf("status %d, output %q", status, output)
	}
}

func TestFailuresExitWithOneAndNameTheCause(t *testing.T) {
	directory := t.TempDir()
	broken := filepath.Join(directory, "broken.toml")
	if err := os.WriteFile(broken, []byte("[editor]\ncolour = 1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	for name, test := range map[string]struct {
		arguments []string
		want      string
	}{
		"configuration with a mistake": {[]string{"open", "--configuration", broken, "note.md"}, `unknown key "editor.colour"`},
		"directory as document":        {[]string{"open", "--no-browser", directory}, "aun: "},
		"check of a missing path":      {[]string{"check", filepath.Join(directory, "missing")}, "no such file or directory"},
	} {
		status, _, errorOutput := run(t, test.arguments...)
		if status != 1 {
			t.Errorf("%s: status %d, want 1", name, status)
		}
		if !strings.Contains(errorOutput, test.want) {
			t.Errorf("%s: error output %q, want it to contain %q", name, errorOutput, test.want)
		}
	}
}

func TestOptionsMayStandAnywhere(t *testing.T) {
	var failures strings.Builder
	line := newCommandLine(environment{errors: &failures}, "open", "[options] FILE")
	noBrowser := line.Bool("no-browser", false, "")
	level := line.Int("level", 0, "")
	positional, err := line.parse([]string{"--no-browser", "one.md", "--level", "3", "two.md", "--configuration", "file.toml"})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(positional, " ") != "one.md two.md" || !*noBrowser || *level != 3 || line.configurationPath != "file.toml" {
		t.Errorf("positional = %v, noBrowser = %v, level = %d, configuration = %q", positional, *noBrowser, *level, line.configurationPath)
	}
}

func TestOpenServesTheDocumentUntilItIsStopped(t *testing.T) {
	t.Setenv("AUN_CONFIGURATION", filepath.Join(t.TempDir(), "none.toml"))
	path := filepath.Join(t.TempDir(), "note.md")
	if err := os.WriteFile(path, []byte("# note\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	reader, writer := io.Pipe()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		done <- open(ctx, environment{input: strings.NewReader(""), output: writer, errors: io.Discard, logger: slog.New(slog.DiscardHandler)},
			[]string{"--no-browser", "--port", "0", path})
	}()

	address, err := bufio.NewReader(reader).ReadString('\n')
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(address, "http://127.0.0.1:") {
		t.Fatalf("address = %q", address)
	}
	jar, _ := cookiejar.New(nil)
	response, err := (&http.Client{Jar: jar}).Get(strings.TrimSpace(address))
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Errorf("the page answers %d", response.StatusCode)
	}

	cancel()
	select {
	case err := <-done:
		if err != nil && !errors.Is(err, context.Canceled) {
			t.Errorf("open ended with %v", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("open does not end when it is stopped")
	}
}
