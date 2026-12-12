// Package history reads earlier versions of a file from its git repository,
// for the diff view. It only ever runs read-only git commands.
package history

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
)

// ErrNoRepository reports a file that is not in a git repository, or a
// machine without git.
var ErrNoRepository = errors.New("the file is not in a git repository")

// ErrUnknownRevision reports a revision that does not exist or does not
// contain the file.
var ErrUnknownRevision = errors.New("the file does not exist in that revision")

// Revision is one commit that changed the file.
type Revision struct {
	Hash    string `json:"hash"`
	Date    string `json:"date"`
	Subject string `json:"subject"`
}

const maximumRevisions = 100

// A revision is a commit hash, a branch or tag name, or an expression such
// as HEAD~2. It must not look like an option or reach for another path.
var revisionPattern = regexp.MustCompile(`^[0-9A-Za-z_][0-9A-Za-z_./~^@{}-]*$`)

func git(ctx context.Context, path string, arguments ...string) ([]byte, error) {
	command := exec.CommandContext(ctx, "git", append([]string{"-C", filepath.Dir(path)}, arguments...)...)
	var failure bytes.Buffer
	command.Stderr = &failure
	output, err := command.Output()
	if err != nil {
		var missing *exec.Error
		if errors.As(err, &missing) || strings.Contains(failure.String(), "not a git repository") {
			return nil, ErrNoRepository
		}
		return nil, fmt.Errorf("git %s: %s", arguments[0], strings.TrimSpace(failure.String()))
	}
	return output, nil
}

// Revisions lists the commits that changed the file, newest first.
func Revisions(ctx context.Context, path string) ([]Revision, error) {
	output, err := git(ctx, path, "log", "--follow", fmt.Sprintf("--max-count=%d", maximumRevisions),
		"--date=short", "--format=%H%x00%ad%x00%s", "--", filepath.Base(path))
	if err != nil {
		// A repository without commits has no history, which is not a failure.
		if !errors.Is(err, ErrNoRepository) && strings.Contains(err.Error(), "does not have any commits") {
			return []Revision{}, nil
		}
		return nil, err
	}
	revisions := []Revision{}
	for line := range strings.Lines(string(output)) {
		fields := strings.SplitN(strings.TrimRight(line, "\n"), "\x00", 3)
		if len(fields) == 3 {
			revisions = append(revisions, Revision{Hash: fields[0], Date: fields[1], Subject: fields[2]})
		}
	}
	return revisions, nil
}

// Content returns the file as it was in a revision.
func Content(ctx context.Context, path, revision string) (string, error) {
	if !revisionPattern.MatchString(revision) || strings.Contains(revision, "..") {
		return "", fmt.Errorf("%q is not a revision", revision)
	}
	output, err := git(ctx, path, "show", "--end-of-options", revision+":./"+filepath.Base(path))
	if errors.Is(err, ErrNoRepository) {
		return "", err
	}
	if err != nil {
		return "", fmt.Errorf("%w: %s", ErrUnknownRevision, revision)
	}
	return string(output), nil
}
