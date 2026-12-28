package check

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/nyactl/aun/internal/textlines"
)

// fakeBrowser stands in for Chrome: it answers the check page's calls from
// a table of reports by the text of the file.
type fakeBrowser struct {
	reports     map[string]report
	navigateErr error
	evaluateErr error
	visited     []string
	checked     []string
	closed      bool
}

func (browser *fakeBrowser) Navigate(_ context.Context, address string) error {
	browser.visited = append(browser.visited, address)
	return browser.navigateErr
}

func (browser *fakeBrowser) Evaluate(_ context.Context, expression string, result any) error {
	argument, isCheck := strings.CutPrefix(expression, "window.aunCheck(")
	if !isCheck {
		return nil
	}
	if browser.evaluateErr != nil {
		return browser.evaluateErr
	}
	var text string
	if err := json.Unmarshal([]byte(strings.TrimSuffix(argument, ")")), &text); err != nil {
		return err
	}
	browser.checked = append(browser.checked, text)
	encoded, err := json.Marshal(browser.reports[text])
	if err != nil {
		return err
	}
	return json.Unmarshal(encoded, result)
}

func (browser *fakeBrowser) Close() {
	browser.closed = true
}

func (browser *fakeBrowser) launcher() Launcher {
	return func(context.Context) (Browser, error) { return browser, nil }
}

func write(t *testing.T, path, content string) string {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

func read(t *testing.T, path string) string {
	t.Helper()
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(content)
}

func TestRunReportsEveryFailureWithFileAndLine(t *testing.T) {
	directory := t.TempDir()
	good := write(t, filepath.Join(directory, "good.md"), "good\n")
	bad := write(t, filepath.Join(directory, "bad.md"), "bad\n")
	browser := &fakeBrowser{reports: map[string]report{
		"good\n": {Blocks: 2},
		"bad\n": {Blocks: 3, Findings: []Finding{
			{Line: 5, Language: "mermaid", Message: "  Parse error on line 2\nmore detail\n"},
			{Line: 12, Language: "math", Message: "Undefined control sequence"},
		}},
	}}
	var output strings.Builder
	summary, err := Run(context.Background(), browser.launcher(), "http://127.0.0.1:1/check", []string{good, bad}, false, &output)
	if err != nil {
		t.Fatal(err)
	}
	if summary.Files != 2 || summary.Blocks != 5 || len(summary.Findings) != 2 {
		t.Errorf("summary = %+v", summary)
	}
	if summary.Findings[0].Path != bad {
		t.Errorf("the finding belongs to %q, want %q", summary.Findings[0].Path, bad)
	}
	want := bad + ":5: mermaid: Parse error on line 2\n" + bad + ":12: math: Undefined control sequence\n"
	if output.String() != want {
		t.Errorf("output = %q, want %q", output.String(), want)
	}
	if !slices.Equal(browser.visited, []string{"http://127.0.0.1:1/check"}) {
		t.Errorf("visited %v", browser.visited)
	}
	if !slices.Equal(browser.checked, []string{"good\n", "bad\n"}) {
		t.Errorf("checked %q", browser.checked)
	}
	if !browser.closed {
		t.Error("the browser stays open")
	}
}

func TestRunWarnsAboutHardWrapsInMarkdownOnly(t *testing.T) {
	directory := t.TempDir()
	wrapped := report{HardWraps: []textlines.Hunk{{StartLine: 2, EndLine: 5, Lines: []string{"one two three"}}}}
	const content = "# title\n\none\ntwo\nthree\n"
	note := write(t, filepath.Join(directory, "note.md"), content)
	script := write(t, filepath.Join(directory, "script.py"), content)
	browser := &fakeBrowser{reports: map[string]report{content: wrapped}}
	var output strings.Builder
	summary, err := Run(context.Background(), browser.launcher(), "", []string{note, script}, false, &output)
	if err != nil {
		t.Fatal(err)
	}
	if summary.HardWraps != 1 || len(summary.Findings) != 0 {
		t.Errorf("summary = %+v", summary)
	}
	if want := note + ":3: warning: hard-wrapped over 3 lines\n"; output.String() != want {
		t.Errorf("output = %q, want %q", output.String(), want)
	}
	if text := read(t, note); text != content {
		t.Errorf("the file was changed to %q", text)
	}
}

func TestRunWithFixJoinsHardWrapsAndReportsFailuresInTheNewLines(t *testing.T) {
	directory := t.TempDir()
	const content, joined = "one\ntwo\n\nbad\n", "one two\n\nbad\n"
	note := write(t, filepath.Join(directory, "note.md"), content)
	script := write(t, filepath.Join(directory, "script.py"), content)
	link := filepath.Join(directory, "link.md")
	if err := os.Symlink(note, link); err != nil {
		t.Fatal(err)
	}
	browser := &fakeBrowser{reports: map[string]report{
		content: {
			Blocks:    1,
			Findings:  []Finding{{Line: 4, Language: "math", Message: "no"}},
			HardWraps: []textlines.Hunk{{StartLine: 0, EndLine: 2, Lines: []string{"one two"}}},
		},
		joined: {Blocks: 1, Findings: []Finding{{Line: 3, Language: "math", Message: "no"}}},
	}}
	var output strings.Builder
	summary, err := Run(context.Background(), browser.launcher(), "", []string{link, script}, true, &output)
	if err != nil {
		t.Fatal(err)
	}
	if summary.HardWraps != 1 || summary.Blocks != 2 || len(summary.Findings) != 2 {
		t.Errorf("summary = %+v", summary)
	}
	if want := link + ":3: math: no\n" + script + ":4: math: no\n"; output.String() != want {
		t.Errorf("output = %q, want %q", output.String(), want)
	}
	if text := read(t, note); text != joined {
		t.Errorf("the file holds %q, want %q", text, joined)
	}
	if text := read(t, script); text != content {
		t.Errorf("the script was changed to %q", text)
	}
	if information, err := os.Lstat(link); err != nil || information.Mode()&os.ModeSymlink == 0 {
		t.Errorf("the link is gone: %v, err = %v", information, err)
	}
}

func TestRunStartsNoBrowserWithoutFiles(t *testing.T) {
	launched := false
	summary, err := Run(context.Background(), func(context.Context) (Browser, error) {
		launched = true
		return &fakeBrowser{}, nil
	}, "", nil, false, &strings.Builder{})
	if err != nil || launched || summary.Files != 0 {
		t.Errorf("summary = %+v, err = %v, launched = %v", summary, err, launched)
	}
}

func TestRunSaysWhatWentWrong(t *testing.T) {
	file := write(t, filepath.Join(t.TempDir(), "note.md"), "text\n")
	boom := errors.New("boom")
	for name, test := range map[string]struct {
		launch Launcher
		files  []string
		want   string
	}{
		"no browser": {
			launch: func(context.Context) (Browser, error) { return nil, boom },
			files:  []string{file},
			want:   "boom",
		},
		"page does not open": {
			launch: (&fakeBrowser{navigateErr: boom}).launcher(),
			files:  []string{file},
			want:   "opening the check page: boom",
		},
		"rendering fails": {
			launch: (&fakeBrowser{evaluateErr: boom}).launcher(),
			files:  []string{file},
			want:   file + ": boom",
		},
		"rendering takes too long": {
			launch: (&fakeBrowser{evaluateErr: context.DeadlineExceeded}).launcher(),
			files:  []string{file},
			want:   file + ": rendering took longer than 2m0s",
		},
	} {
		_, err := Run(context.Background(), test.launch, "", test.files, false, &strings.Builder{})
		if err == nil || !strings.Contains(err.Error(), test.want) {
			t.Errorf("%s: err = %v, want it to contain %q", name, err, test.want)
		}
	}
}

func TestFilesExpandsDirectoriesToTheirMarkdownFiles(t *testing.T) {
	directory := t.TempDir()
	note := write(t, filepath.Join(directory, "note.md"), "")
	nested := write(t, filepath.Join(directory, "chapters", "one.markdown"), "")
	script := write(t, filepath.Join(directory, "script.py"), "")
	write(t, filepath.Join(directory, ".git", "hidden.md"), "")
	write(t, filepath.Join(directory, "node_modules", "package", "README.md"), "")

	files, err := Files([]string{directory, script})
	if err != nil {
		t.Fatal(err)
	}
	slices.Sort(files)
	want := []string{nested, note, script}
	slices.Sort(want)
	if !slices.Equal(files, want) {
		t.Errorf("files = %v, want %v", files, want)
	}
	if _, err := Files([]string{filepath.Join(directory, "missing")}); err == nil {
		t.Error("a missing path is accepted")
	}
}

func TestFindChromeTakesTheNamedBinaryOrSaysHowToNameOne(t *testing.T) {
	binary := write(t, filepath.Join(t.TempDir(), "chrome"), "")
	if err := os.Chmod(binary, 0o755); err != nil {
		t.Fatal(err)
	}
	if found, err := FindChrome(binary); err != nil || found != binary {
		t.Errorf("found %q, err = %v", found, err)
	}
	if _, err := FindChrome(filepath.Join(t.TempDir(), "missing")); err == nil {
		t.Error("a missing binary is accepted")
	}
}
