// Package check renders every diagram and formula of Markdown files in a
// headless browser, with the same page code the editor uses, and reports
// the ones that fail. It also finds hard-wrapped text, and joins its lines
// if asked to.
package check

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/nyactl/aun/internal/document"
	"github.com/nyactl/aun/internal/protocol"
	"github.com/nyactl/aun/internal/textlines"
)

// Finding is one block that did not render.
type Finding struct {
	Path     string
	Line     int    `json:"line"`
	Language string `json:"language"`
	Message  string `json:"message"`
}

// Summary counts what a run looked at.
type Summary struct {
	Files    int
	Blocks   int
	Findings []Finding
	// HardWraps counts the hard-wrapped texts found, joined or not.
	HardWraps int
}

type report struct {
	Blocks   int       `json:"blocks"`
	Findings []Finding `json:"findings"`
	// HardWraps join the lines of each hard-wrapped text.
	HardWraps []textlines.Hunk `json:"hardWraps"`
}

const (
	pageTimeout = time.Minute
	fileTimeout = 2 * time.Minute
)

// waitUntilReady resolves once the page's script has run and its renderers
// are set up; the script announces that with a promise.
const waitUntilReady = `new Promise((resolve) => {
  const look = () => (window.aunCheckReady ? resolve(window.aunCheckReady) : setTimeout(look, 20));
  look();
})`

// Browser is the page a run renders in.
type Browser interface {
	Navigate(ctx context.Context, address string) error
	// Evaluate runs a JavaScript expression in the page, waits for the
	// promise it returns, and decodes its value into result.
	Evaluate(ctx context.Context, expression string, result any) error
	Close()
}

// Launcher starts the browser of a run.
type Launcher func(ctx context.Context) (Browser, error)

// Files expands the paths to check: a file stands for itself, a directory
// for the Markdown files below it. Hidden directories and node_modules are
// skipped.
func Files(paths []string) ([]string, error) {
	var files []string
	for _, path := range paths {
		information, err := os.Stat(path)
		if err != nil {
			return nil, err
		}
		if !information.IsDir() {
			files = append(files, path)
			continue
		}
		err = filepath.WalkDir(path, func(entryPath string, entry fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			name := entry.Name()
			if entry.IsDir() {
				if entryPath != path && (strings.HasPrefix(name, ".") || name == "node_modules") {
					return filepath.SkipDir
				}
				return nil
			}
			if document.Kind(entryPath) == protocol.KindMarkdown {
				files = append(files, entryPath)
			}
			return nil
		})
		if err != nil {
			return nil, err
		}
	}
	return files, nil
}

// Run renders the blocks of every file in the page at address, in a browser
// from launch, and writes one line per failure to output, in the form
// editors and CI systems read: path:line: language: message. Hard-wrapped
// text in Markdown files gets a line of the same form as a warning; with
// fix its lines are joined in the file instead.
func Run(ctx context.Context, launch Launcher, address string, files []string, fix bool, output io.Writer) (Summary, error) {
	summary := Summary{Files: len(files)}
	if len(files) == 0 {
		return summary, nil
	}
	started, err := launch(ctx)
	if err != nil {
		return summary, err
	}
	defer started.Close()

	pageContext, cancel := context.WithTimeout(ctx, pageTimeout)
	defer cancel()
	if err := started.Navigate(pageContext, address); err != nil {
		return summary, fmt.Errorf("opening the check page: %w", err)
	}
	if err := started.Evaluate(pageContext, waitUntilReady, nil); err != nil {
		return summary, fmt.Errorf("the check page did not start: %w", err)
	}

	for _, path := range files {
		text, err := document.Read(path)
		if err != nil {
			return summary, err
		}
		result, err := checkText(ctx, started, path, text)
		if err != nil {
			return summary, err
		}
		if document.Kind(path) != protocol.KindMarkdown {
			result.HardWraps = nil
		}
		summary.HardWraps += len(result.HardWraps)
		if fix && len(result.HardWraps) > 0 {
			text, err = joinHardWraps(path, text, result.HardWraps)
			if err != nil {
				return summary, fmt.Errorf("%s: %w", path, err)
			}
			// The failures are reported with their lines in the new text.
			result, err = checkText(ctx, started, path, text)
			if err != nil {
				return summary, err
			}
			result.HardWraps = nil
		}
		summary.Blocks += result.Blocks
		for _, finding := range result.Findings {
			finding.Path = path
			summary.Findings = append(summary.Findings, finding)
			message, _, _ := strings.Cut(strings.TrimSpace(finding.Message), "\n")
			fmt.Fprintf(output, "%s:%d: %s: %s\n", path, finding.Line, finding.Language, message)
		}
		for _, wrap := range result.HardWraps {
			fmt.Fprintf(output, "%s:%d: warning: hard-wrapped over %d lines\n",
				path, wrap.StartLine+1, wrap.EndLine-wrap.StartLine)
		}
	}
	return summary, nil
}

func checkText(ctx context.Context, browser Browser, path, text string) (report, error) {
	var result report
	encoded, err := json.Marshal(text)
	if err != nil {
		return result, err
	}
	ctx, cancel := context.WithTimeout(ctx, fileTimeout)
	defer cancel()
	err = browser.Evaluate(ctx, "window.aunCheck("+string(encoded)+")", &result)
	if errors.Is(err, context.DeadlineExceeded) {
		return result, fmt.Errorf("%s: rendering took longer than %s", path, fileTimeout)
	}
	if err != nil {
		return result, fmt.Errorf("%s: %w", path, err)
	}
	return result, nil
}

// joinHardWraps applies the wraps to the file and returns its new text.
func joinHardWraps(path, text string, wraps []textlines.Hunk) (string, error) {
	lines, err := textlines.Apply(textlines.Split(text), wraps)
	if err != nil {
		return "", err
	}
	// Writing replaces the file, which would turn a symbolic link into a copy.
	target, err := filepath.EvalSymlinks(path)
	if err != nil {
		return "", err
	}
	joined := textlines.Join(lines)
	return joined, document.Write(target, joined)
}
