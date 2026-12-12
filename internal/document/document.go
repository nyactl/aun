// Package document reads, writes and watches the file lantern edits.
package document

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/fsnotify/fsnotify"

	"github.com/nyactl/lantern/internal/protocol"
)

var markdownExtensions = []string{".md", ".markdown", ".mdown", ".mkd"}

// Kind tells from the file name whether the page offers the Markdown preview.
func Kind(path string) protocol.DocumentKind {
	if slices.Contains(markdownExtensions, strings.ToLower(filepath.Ext(path))) {
		return protocol.KindMarkdown
	}
	return protocol.KindText
}

// Read returns the file's text. A missing file reads as empty text, so a new
// file can be opened and comes into being with the first save.
func Read(path string) (string, error) {
	content, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if !utf8.Valid(content) {
		return "", fmt.Errorf("%s is not UTF-8 text", path)
	}
	return string(content), nil
}

// Write replaces the file's content in one step, so a reader never sees half
// a file, and keeps the permissions of an existing file.
func Write(path, text string) error {
	mode := fs.FileMode(0o644)
	if information, err := os.Stat(path); err == nil {
		mode = information.Mode().Perm()
	}
	temporary, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+".lantern-*")
	if err != nil {
		return err
	}
	defer os.Remove(temporary.Name())
	if _, err := temporary.WriteString(text); err != nil {
		temporary.Close()
		return err
	}
	if err := temporary.Chmod(mode); err != nil {
		temporary.Close()
		return err
	}
	if err := temporary.Close(); err != nil {
		return err
	}
	return os.Rename(temporary.Name(), path)
}

const settleDelay = 50 * time.Millisecond

// Watch calls changed after the file was written, created or replaced. It
// watches the directory because tools that save by renaming a new file into
// place would silently end a watch on the file itself.
func Watch(path string, changed func()) (stop func(), err error) {
	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		return nil, err
	}
	if err := watcher.Add(filepath.Dir(path)); err != nil {
		watcher.Close()
		return nil, err
	}
	name := filepath.Base(path)
	go func() {
		var settle *time.Timer
		for {
			select {
			case event, open := <-watcher.Events:
				if !open {
					return
				}
				if filepath.Base(event.Name) != name || event.Op == fsnotify.Chmod {
					continue
				}
				if settle != nil {
					settle.Stop()
				}
				settle = time.AfterFunc(settleDelay, changed)
			case _, open := <-watcher.Errors:
				if !open {
					return
				}
			}
		}
	}()
	return func() { watcher.Close() }, nil
}
