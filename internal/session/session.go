// Package session keeps one document in step between the file on disk, the
// browser pages showing it and, when attached, the editor that owns it.
//
// All state belongs to one goroutine: every exported method posts a task to
// it, so the code below never needs a lock.
package session

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"path/filepath"
	"slices"
	"time"

	"github.com/nyactl/lantern/internal/configuration"
	"github.com/nyactl/lantern/internal/document"
	"github.com/nyactl/lantern/internal/merge"
	"github.com/nyactl/lantern/internal/protocol"
	"github.com/nyactl/lantern/internal/textlines"
)

// Recipient is a browser page. Deliver must not block.
type Recipient interface {
	Deliver(message any)
}

// historyLength is how many revisions back an edit may be based and still be
// merged; older bases are answered as conflicts.
const historyLength = 1000

type Session struct {
	path          string
	configuration configuration.Configuration
	logger        *slog.Logger
	tasks         chan func()

	lines        []string
	revision     int
	history      map[int][]string
	diskText     string
	modified     bool
	diskConflict bool
	recipients   map[Recipient]struct{}
	saveTimer    *time.Timer

	editor  *editorLink
	queue   []*pendingEdit
	applied *pendingEdit
}

type pendingEdit struct {
	from            Recipient
	edit            protocol.Edit
	mine            []string
	patchIdentifier int
	attempts        int
}

// Open reads the file and returns a session for it. Run must be started for
// the session to do anything.
func Open(path string, loaded configuration.Configuration, logger *slog.Logger) (*Session, error) {
	absolute, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	text, err := document.Read(absolute)
	if err != nil {
		return nil, err
	}
	session := &Session{
		path:          absolute,
		configuration: loaded,
		logger:        logger,
		tasks:         make(chan func(), 64),
		lines:         textlines.Split(text),
		history:       map[int][]string{},
		diskText:      text,
		recipients:    map[Recipient]struct{}{},
	}
	session.history[0] = session.lines
	return session, nil
}

// Path returns the absolute path of the document.
func (session *Session) Path() string {
	return session.path
}

// Run processes tasks and file changes until the context ends.
func (session *Session) Run(ctx context.Context) error {
	stop, err := document.Watch(session.path, func() { session.post(session.diskChanged) })
	if err != nil {
		return fmt.Errorf("watching %s: %w", session.path, err)
	}
	defer stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case task := <-session.tasks:
			task()
		}
	}
}

func (session *Session) post(task func()) {
	session.tasks <- task
}

func (session *Session) Join(recipient Recipient) {
	session.post(func() {
		session.recipients[recipient] = struct{}{}
		encoded, err := json.Marshal(session.configuration)
		if err != nil {
			session.logger.Error("encoding the configuration", "error", err)
			return
		}
		recipient.Deliver(protocol.Welcome{
			Type:            protocol.TypeWelcome,
			ProtocolVersion: protocol.Version,
			Document: protocol.Document{
				Path:     session.path,
				Name:     filepath.Base(session.path),
				Kind:     document.Kind(session.path),
				Revision: session.revision,
				Text:     textlines.Join(session.lines),
			},
			State:         session.state(),
			Configuration: encoded,
		})
	})
}

func (session *Session) Leave(recipient Recipient) {
	session.post(func() { delete(session.recipients, recipient) })
}

func (session *Session) Edit(from Recipient, edit protocol.Edit) {
	session.post(func() {
		pending := &pendingEdit{from: from, edit: edit}
		if session.editor != nil {
			session.queue = append(session.queue, pending)
			session.advanceQueue()
			return
		}
		mine, merged, accepted := session.mergeEdit(pending)
		if !accepted {
			return
		}
		session.commit(merged, protocol.OriginBrowser, from)
		session.accept(pending, mine)
		session.setModified(textlines.Join(session.lines) != session.diskText)
		session.scheduleSave()
	})
}

func (session *Session) Save(force bool) {
	session.post(func() { session.save(force) })
}

// Reload discards unsaved edits in favour of the file on disk.
func (session *Session) Reload() {
	session.post(func() {
		if session.editor != nil {
			session.editor.send(protocol.Envelope{Type: protocol.TypeCheckTime})
			return
		}
		text, err := document.Read(session.path)
		if err != nil {
			session.notify("error", fmt.Sprintf("Reading the file failed: %v", err))
			return
		}
		session.diskText = text
		session.diskConflict = false
		session.commit(textlines.Split(text), protocol.OriginDisk, nil)
		session.modified = false
		session.broadcastState()
	})
}

// Undo and Redo go to the editor, whose undo history is the only one that
// knows every change. Without an editor the page uses its own history.
func (session *Session) Undo() {
	session.forward(protocol.Envelope{Type: protocol.TypeUndo})
}

func (session *Session) Redo() {
	session.forward(protocol.Envelope{Type: protocol.TypeRedo})
}

func (session *Session) MoveCursor(line, column int) {
	session.forward(protocol.Position{Type: protocol.TypeCursor, Line: line, Column: column})
}

func (session *Session) forward(message any) {
	session.post(func() {
		if session.editor != nil {
			session.editor.send(message)
		}
	})
}

// mergeEdit turns an edit into the browser's text and its merge with the
// current text. It answers the edit itself when the two conflict.
func (session *Session) mergeEdit(pending *pendingEdit) (mine, merged []string, accepted bool) {
	base, known := session.history[pending.edit.BaseRevision]
	if !known {
		session.reject(pending, nil)
		return nil, nil, false
	}
	mine, err := textlines.Apply(base, pending.edit.Hunks)
	if err != nil {
		session.logger.Warn("edit does not fit its base revision", "error", err)
		session.reject(pending, nil)
		return nil, nil, false
	}
	if pending.edit.BaseRevision == session.revision {
		return mine, mine, true
	}
	result := merge.Three(base, mine, session.lines)
	if result.Conflicts > 0 {
		session.reject(pending, textlines.Difference(mine, result.Lines))
		return nil, nil, false
	}
	return mine, result.Lines, true
}

func (session *Session) accept(pending *pendingEdit, mine []string) {
	pending.from.Deliver(protocol.EditAccepted{
		Type:           protocol.TypeEditAccepted,
		EditIdentifier: pending.edit.EditIdentifier,
		Revision:       session.revision,
		Hunks:          hunksOrEmpty(textlines.Difference(mine, session.lines)),
	})
}

func (session *Session) reject(pending *pendingEdit, resolution []textlines.Hunk) {
	pending.from.Deliver(protocol.EditRejected{
		Type:           protocol.TypeEditRejected,
		EditIdentifier: pending.edit.EditIdentifier,
		Revision:       session.revision,
		Resolution:     hunksOrEmpty(resolution),
	})
}

// commit makes lines the shared text and tells every page except the one
// that caused the change.
func (session *Session) commit(lines []string, origin protocol.Origin, except Recipient) {
	hunks := textlines.Difference(session.lines, lines)
	if len(hunks) == 0 {
		return
	}
	session.lines = lines
	session.revision++
	session.history[session.revision] = lines
	delete(session.history, session.revision-historyLength)
	message := protocol.Changed{
		Type:         protocol.TypeChanged,
		BaseRevision: session.revision - 1,
		Revision:     session.revision,
		Hunks:        hunks,
		Origin:       origin,
	}
	for recipient := range session.recipients {
		if recipient != except {
			recipient.Deliver(message)
		}
	}
}

func (session *Session) state() protocol.State {
	return protocol.State{
		Type:           protocol.TypeState,
		Modified:       session.modified,
		EditorAttached: session.editor != nil,
		DiskConflict:   session.diskConflict,
	}
}

func (session *Session) broadcast(message any) {
	for recipient := range session.recipients {
		recipient.Deliver(message)
	}
}

func (session *Session) broadcastState() {
	session.broadcast(session.state())
}

func (session *Session) setModified(modified bool) {
	if session.modified != modified {
		session.modified = modified
		session.broadcastState()
	}
}

func (session *Session) notify(level, message string) {
	session.broadcast(protocol.Notification{Type: protocol.TypeNotification, Level: level, Message: message})
}

func (session *Session) scheduleSave() {
	if !session.configuration.Editor.AutomaticSave {
		return
	}
	if session.saveTimer != nil {
		session.saveTimer.Stop()
	}
	delay := time.Duration(session.configuration.Editor.AutomaticSaveDelayMilliseconds) * time.Millisecond
	session.saveTimer = time.AfterFunc(delay, func() { session.post(func() { session.save(false) }) })
}

func (session *Session) save(force bool) {
	if session.editor != nil {
		session.editor.send(protocol.Envelope{Type: protocol.TypeSave})
		return
	}
	if session.diskConflict && !force {
		return
	}
	text := textlines.Join(session.lines)
	if err := document.Write(session.path, text); err != nil {
		session.notify("error", fmt.Sprintf("Saving failed: %v", err))
		return
	}
	session.diskText = text
	session.diskConflict = false
	session.modified = false
	session.broadcastState()
}

// diskChanged folds a change someone else made to the file into the shared
// text. Unsaved edits are merged with it; if they conflict, the shared text
// stays and the page asks the user which side to keep.
func (session *Session) diskChanged() {
	if session.editor != nil {
		session.editor.send(protocol.Envelope{Type: protocol.TypeCheckTime})
		return
	}
	text, err := document.Read(session.path)
	if err != nil {
		session.notify("warning", fmt.Sprintf("The file changed on disk and cannot be read: %v", err))
		return
	}
	if text == session.diskText {
		return
	}
	base := textlines.Split(session.diskText)
	theirs := textlines.Split(text)
	session.diskText = text
	if !session.modified {
		session.commit(theirs, protocol.OriginDisk, nil)
		return
	}
	result := merge.Three(base, session.lines, theirs)
	if result.Conflicts > 0 {
		session.diskConflict = true
		session.broadcastState()
		return
	}
	session.commit(result.Lines, protocol.OriginDisk, nil)
	session.setModified(!slices.Equal(result.Lines, theirs))
	session.scheduleSave()
}

// hunksOrEmpty keeps "no hunks" an empty list in JSON, which the page and
// the editor plugin iterate without a null check.
func hunksOrEmpty(hunks []textlines.Hunk) []textlines.Hunk {
	if hunks == nil {
		return []textlines.Hunk{}
	}
	return hunks
}
