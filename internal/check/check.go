// Package check renders every diagram and formula of Markdown files in a
// headless browser, with the same page code the editor uses, and reports
// the ones that fail.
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
}

type report struct {
	Blocks   int       `json:"blocks"`
	Findings []Finding `json:"findings"`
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
// editors and CI systems read: path:line: language: message.
func Run(ctx context.Context, launch Launcher, address string, files []string, output io.Writer) (Summary, error) {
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
		encoded, err := json.Marshal(text)
		if err != nil {
			return summary, err
		}
		var result report
		fileContext, cancel := context.WithTimeout(ctx, fileTimeout)
		err = started.Evaluate(fileContext, "window.aunCheck("+string(encoded)+")", &result)
		cancel()
		if errors.Is(err, context.DeadlineExceeded) {
			return summary, fmt.Errorf("%s: rendering took longer than %s", path, fileTimeout)
		}
		if err != nil {
			return summary, fmt.Errorf("%s: %w", path, err)
		}
		summary.Blocks += result.Blocks
		for _, finding := range result.Findings {
			finding.Path = path
			summary.Findings = append(summary.Findings, finding)
			message, _, _ := strings.Cut(strings.TrimSpace(finding.Message), "\n")
			fmt.Fprintf(output, "%s:%d: %s: %s\n", path, finding.Line, finding.Language, message)
		}
	}
	return summary, nil
}
