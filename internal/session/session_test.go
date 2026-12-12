package session

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/nyactl/lantern/internal/configuration"
	"github.com/nyactl/lantern/internal/protocol"
	"github.com/nyactl/lantern/internal/textlines"
)

const patience = 5 * time.Second

// fakePage records what the session delivers to one browser page.
type fakePage struct {
	t        *testing.T
	messages chan any
}

func (page *fakePage) Deliver(message any) {
	page.messages <- message
}

func next[Message any](page *fakePage) Message {
	page.t.Helper()
	for {
		select {
		case message := <-page.messages:
			if typed, matches := message.(Message); matches {
				return typed
			}
		case <-time.After(patience):
			var zero Message
			page.t.Fatalf("no %T arrived", zero)
		}
	}
}

func (page *fakePage) expectQuiet() {
	page.t.Helper()
	select {
	case message := <-page.messages:
		if _, isState := message.(protocol.State); !isState {
			page.t.Fatalf("unexpected message %#v", message)
		}
	case <-time.After(100 * time.Millisecond):
	}
}

type harness struct {
	t       *testing.T
	session *Session
	path    string
}

func start(t *testing.T, text string, adjust func(*configuration.Configuration)) *harness {
	t.Helper()
	path := filepath.Join(t.TempDir(), "note.md")
	if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
	loaded := configuration.Default()
	loaded.Editor.AutomaticSaveDelayMilliseconds = 10
	if adjust != nil {
		adjust(&loaded)
	}
	opened, err := Open(path, loaded, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		if err := opened.Run(ctx); err != nil {
			t.Error(err)
		}
	}()
	t.Cleanup(func() {
		cancel()
		<-stopped
	})
	return &harness{t: t, session: opened, path: path}
}

func (harness *harness) join() (*fakePage, protocol.Welcome) {
	page := &fakePage{t: harness.t, messages: make(chan any, 100)}
	harness.session.Join(page)
	return page, next[protocol.Welcome](page)
}

func (harness *harness) fileBecomes(want string) {
	harness.t.Helper()
	deadline := time.Now().Add(patience)
	for {
		content, _ := os.ReadFile(harness.path)
		if string(content) == want {
			return
		}
		if time.Now().After(deadline) {
			harness.t.Fatalf("file is %q, want %q", content, want)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func manualSave(loaded *configuration.Configuration) {
	loaded.Editor.AutomaticSave = false
}

func edit(identifier, baseRevision int, hunks ...textlines.Hunk) protocol.Edit {
	return protocol.Edit{Type: protocol.TypeEdit, EditIdentifier: identifier, BaseRevision: baseRevision, Hunks: hunks}
}

func replaceLine(line int, text string) textlines.Hunk {
	return textlines.Hunk{StartLine: line, EndLine: line + 1, Lines: []string{text}}
}

func TestWelcomeCarriesTheFile(t *testing.T) {
	harness := start(t, "a\r\nb\n", nil)
	_, welcome := harness.join()
	if welcome.Document.Text != "a\r\nb\n" || welcome.Document.Kind != protocol.KindMarkdown || welcome.Document.Revision != 0 {
		t.Errorf("welcome document = %+v", welcome.Document)
	}
	if welcome.ProtocolVersion != protocol.Version || welcome.State.Modified || welcome.State.EditorAttached {
		t.Errorf("welcome = %+v", welcome)
	}
}

func TestEditIsBroadcastAcknowledgedAndSaved(t *testing.T) {
	harness := start(t, "a\nb\nc\n", nil)
	author, _ := harness.join()
	reader, _ := harness.join()

	harness.session.Edit(author, edit(1, 0, replaceLine(1, "B")))

	accepted := next[protocol.EditAccepted](author)
	if accepted.EditIdentifier != 1 || accepted.Revision != 1 || len(accepted.Hunks) != 0 {
		t.Errorf("accepted = %+v", accepted)
	}
	changed := next[protocol.Changed](reader)
	if changed.BaseRevision != 0 || changed.Revision != 1 || changed.Origin != protocol.OriginBrowser ||
		len(changed.Hunks) != 1 || changed.Hunks[0].Lines[0] != "B" {
		t.Errorf("changed = %+v", changed)
	}
	harness.fileBecomes("a\nB\nc\n")
}

func TestStaleEditIsMergedWithWhatHappenedSince(t *testing.T) {
	harness := start(t, "a\nb\nc\n", manualSave)
	first, _ := harness.join()
	second, _ := harness.join()

	harness.session.Edit(first, edit(1, 0, replaceLine(0, "A")))
	next[protocol.EditAccepted](first)
	next[protocol.Changed](second)

	harness.session.Edit(second, edit(1, 0, replaceLine(2, "C")))
	accepted := next[protocol.EditAccepted](second)
	if accepted.Revision != 2 || len(accepted.Hunks) != 1 || accepted.Hunks[0].Lines[0] != "A" {
		t.Errorf("the answer does not bring the other change along: %+v", accepted)
	}
	changed := next[protocol.Changed](first)
	if changed.Hunks[0].Lines[0] != "C" {
		t.Errorf("changed = %+v", changed)
	}
}

func TestConflictingEditIsRejectedAndNothingIsOverwritten(t *testing.T) {
	harness := start(t, "a\nb\nc\nd\n", manualSave)
	first, _ := harness.join()
	second, _ := harness.join()

	harness.session.Edit(first, edit(1, 0, replaceLine(1, "first"), replaceLine(3, "D")))
	next[protocol.EditAccepted](first)
	next[protocol.Changed](second)

	harness.session.Edit(second, edit(7, 0, replaceLine(1, "second")))
	rejected := next[protocol.EditRejected](second)
	if rejected.EditIdentifier != 7 || rejected.Revision != 1 {
		t.Errorf("rejected = %+v", rejected)
	}
	mine := []string{"a", "second", "c", "d", ""}
	resolved, err := textlines.Apply(mine, rejected.Resolution)
	if err != nil || textlines.Join(resolved) != "a\nsecond\nc\nD\n" {
		t.Errorf("resolution gives %q, %v", textlines.Join(resolved), err)
	}
	first.expectQuiet()

	harness.session.Save(false)
	harness.fileBecomes("a\nfirst\nc\nD\n")
}

func TestOutsideChangeReloadsACleanDocument(t *testing.T) {
	harness := start(t, "one\n", nil)
	page, _ := harness.join()
	if err := os.WriteFile(harness.path, []byte("one\ntwo\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	changed := next[protocol.Changed](page)
	if changed.Origin != protocol.OriginDisk || changed.Hunks[0].Lines[0] != "two" {
		t.Errorf("changed = %+v", changed)
	}
}

func TestOutsideChangeMergesWithUnsavedEdits(t *testing.T) {
	harness := start(t, "a\nb\nc\n", manualSave)
	page, _ := harness.join()
	harness.session.Edit(page, edit(1, 0, replaceLine(0, "mine")))
	next[protocol.EditAccepted](page)

	if err := os.WriteFile(harness.path, []byte("a\nb\ntheirs\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	changed := next[protocol.Changed](page)
	if changed.Hunks[0].Lines[0] != "theirs" {
		t.Errorf("changed = %+v", changed)
	}
	harness.session.Save(false)
	harness.fileBecomes("mine\nb\ntheirs\n")
}

func TestOutsideConflictWaitsForADecision(t *testing.T) {
	harness := start(t, "a\nb\n", manualSave)
	page, _ := harness.join()
	harness.session.Edit(page, edit(1, 0, replaceLine(0, "mine")))
	next[protocol.EditAccepted](page)
	next[protocol.State](page)

	if err := os.WriteFile(harness.path, []byte("theirs\nb\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if state := next[protocol.State](page); !state.DiskConflict {
		t.Fatalf("state = %+v", state)
	}
	harness.session.Save(false)
	time.Sleep(50 * time.Millisecond)
	harness.fileBecomes("theirs\nb\n")

	harness.session.Save(true)
	harness.fileBecomes("mine\nb\n")
	if state := next[protocol.State](page); state.DiskConflict || state.Modified {
		t.Errorf("state after the forced save = %+v", state)
	}
}

func TestReloadDiscardsUnsavedEdits(t *testing.T) {
	harness := start(t, "a\n", manualSave)
	page, _ := harness.join()
	harness.session.Edit(page, edit(1, 0, replaceLine(0, "mine")))
	next[protocol.EditAccepted](page)
	harness.session.Reload()
	changed := next[protocol.Changed](page)
	if changed.Origin != protocol.OriginDisk || changed.Hunks[0].Lines[0] != "a" {
		t.Errorf("changed = %+v", changed)
	}
}

// fakeEditor plays the editor plugin's side of the protocol.
type fakeEditor struct {
	t        *testing.T
	toServer *json.Encoder
	incoming *bufio.Scanner
	done     chan error
}

func attach(harness *harness, lines []string) *fakeEditor {
	harness.t.Helper()
	serverInput, editorOutput := io.Pipe()
	editorInput, serverOutput := io.Pipe()
	editor := &fakeEditor{
		t:        harness.t,
		toServer: json.NewEncoder(editorOutput),
		incoming: bufio.NewScanner(editorInput),
		done:     make(chan error, 1),
	}
	go func() { editor.done <- harness.session.ServeEditor(serverInput, serverOutput, "http://address") }()
	harness.t.Cleanup(func() { editorOutput.Close() })
	editor.send(protocol.Attach{Type: protocol.TypeAttach, ProtocolVersion: protocol.Version, Tick: 10, Lines: lines})
	var ready protocol.Ready
	editor.receive(protocol.TypeReady, &ready)
	if ready.Address != "http://address" || ready.ProtocolVersion != protocol.Version {
		harness.t.Fatalf("ready = %+v", ready)
	}
	return editor
}

func (editor *fakeEditor) send(message any) {
	editor.t.Helper()
	if err := editor.toServer.Encode(message); err != nil {
		editor.t.Fatal(err)
	}
}

func (editor *fakeEditor) receive(wantType string, into any) {
	editor.t.Helper()
	received := make(chan bool, 1)
	go func() { received <- editor.incoming.Scan() }()
	select {
	case scanned := <-received:
		if !scanned {
			editor.t.Fatalf("the server closed the editor connection: %v", editor.incoming.Err())
		}
	case <-time.After(patience):
		editor.t.Fatalf("no %s message arrived", wantType)
	}
	messageType, err := protocol.Decode(editor.incoming.Bytes())
	if err != nil || messageType != wantType {
		editor.t.Fatalf("got %s (%v), want %s", editor.incoming.Bytes(), err, wantType)
	}
	if into != nil {
		if err := json.Unmarshal(editor.incoming.Bytes(), into); err != nil {
			editor.t.Fatal(err)
		}
	}
}

func bufferChanged(tick, line int, text string, lineCount, patchIdentifier int) protocol.BufferChanged {
	return protocol.BufferChanged{
		Type: protocol.TypeBufferChanged, Tick: tick, Hunk: replaceLine(line, text),
		LineCount: lineCount, PatchIdentifier: patchIdentifier,
	}
}

func TestAttachedEditorBufferBecomesTheSharedText(t *testing.T) {
	harness := start(t, "on disk\n", nil)
	page, _ := harness.join()
	attach(harness, []string{"in the buffer", "second"})

	changed := next[protocol.Changed](page)
	if changed.Origin != protocol.OriginEditor {
		t.Errorf("changed = %+v", changed)
	}
	if state := next[protocol.State](page); !state.EditorAttached {
		t.Errorf("state = %+v", state)
	}
	_, welcome := harness.join()
	if welcome.Document.Text != "in the buffer\nsecond\n" {
		t.Errorf("text = %q", welcome.Document.Text)
	}
}

func TestTypingInTheEditorReachesThePage(t *testing.T) {
	harness := start(t, "a\nb\n", nil)
	editor := attach(harness, []string{"a", "b"})
	page, _ := harness.join()

	editor.send(bufferChanged(11, 1, "B", 2, 0))
	changed := next[protocol.Changed](page)
	if changed.Origin != protocol.OriginEditor || changed.Hunks[0].StartLine != 1 || changed.Hunks[0].Lines[0] != "B" {
		t.Errorf("changed = %+v", changed)
	}
}

func TestBrowserEditGoesThroughTheEditorBuffer(t *testing.T) {
	harness := start(t, "a\nb\n", nil)
	editor := attach(harness, []string{"a", "b"})
	author, welcome := harness.join()
	reader, _ := harness.join()

	harness.session.Edit(author, edit(1, welcome.Document.Revision, replaceLine(0, "A")))
	var patch protocol.ApplyPatch
	editor.receive(protocol.TypeApplyPatch, &patch)
	if patch.ExpectedTick != 10 || len(patch.Hunks) != 1 || patch.Hunks[0].Lines[0] != "A" {
		t.Fatalf("patch = %+v", patch)
	}
	author.expectQuiet()

	editor.send(bufferChanged(11, 0, "A", 2, patch.PatchIdentifier))
	editor.send(protocol.PatchApplied{Type: protocol.TypePatchApplied, PatchIdentifier: patch.PatchIdentifier})
	if changed := next[protocol.Changed](reader); changed.Origin != protocol.OriginBrowser {
		t.Errorf("changed = %+v", changed)
	}
	if accepted := next[protocol.EditAccepted](author); accepted.EditIdentifier != 1 || len(accepted.Hunks) != 0 {
		t.Errorf("accepted = %+v", accepted)
	}
	editor.receive(protocol.TypeSave, nil)
}

func TestPatchIsMergedAgainWhenTheEditorMovedOn(t *testing.T) {
	harness := start(t, "a\nb\nc\n", manualSave)
	editor := attach(harness, []string{"a", "b", "c"})
	page, welcome := harness.join()

	harness.session.Edit(page, edit(1, welcome.Document.Revision, replaceLine(0, "A")))
	var first protocol.ApplyPatch
	editor.receive(protocol.TypeApplyPatch, &first)

	// The user typed in the editor before the patch arrived there.
	editor.send(bufferChanged(11, 2, "C", 3, 0))
	editor.send(protocol.PatchRejected{Type: protocol.TypePatchRejected, PatchIdentifier: first.PatchIdentifier, Tick: 11})

	var second protocol.ApplyPatch
	editor.receive(protocol.TypeApplyPatch, &second)
	if second.ExpectedTick != 11 || second.PatchIdentifier == first.PatchIdentifier ||
		len(second.Hunks) != 1 || second.Hunks[0].StartLine != 0 {
		t.Fatalf("second patch = %+v", second)
	}
	editor.send(bufferChanged(12, 0, "A", 3, second.PatchIdentifier))
	editor.send(protocol.PatchApplied{Type: protocol.TypePatchApplied, PatchIdentifier: second.PatchIdentifier})

	accepted := next[protocol.EditAccepted](page)
	if len(accepted.Hunks) != 1 || accepted.Hunks[0].Lines[0] != "C" {
		t.Errorf("the answer does not bring the editor's change along: %+v", accepted)
	}
}

func TestBrowserEditConflictingWithTheEditorIsRejected(t *testing.T) {
	harness := start(t, "a\nb\n", manualSave)
	editor := attach(harness, []string{"a", "b"})
	page, welcome := harness.join()

	editor.send(bufferChanged(11, 0, "editor", 2, 0))
	next[protocol.Changed](page)
	harness.session.Edit(page, edit(1, welcome.Document.Revision, replaceLine(0, "browser")))
	next[protocol.EditRejected](page)

	_, later := harness.join()
	if later.Document.Text != "editor\nb\n" {
		t.Errorf("the editor's text was overwritten: %q", later.Document.Text)
	}
}

func TestDriftedMirrorAsksForTheWholeBuffer(t *testing.T) {
	harness := start(t, "a\n", nil)
	editor := attach(harness, []string{"a"})
	page, _ := harness.join()

	editor.send(bufferChanged(11, 0, "A", 5, 0))
	editor.receive(protocol.TypeRequestBuffer, nil)
	editor.send(protocol.BufferReplaced{Type: protocol.TypeBufferReplaced, Tick: 12, Lines: []string{"x", "y"}})
	next[protocol.Changed](page)
	_, welcome := harness.join()
	if welcome.Document.Text != "x\ny\n" {
		t.Errorf("text = %q", welcome.Document.Text)
	}
}

func TestUndoSaveAndCursorAreForwardedToTheEditor(t *testing.T) {
	harness := start(t, "a\n", nil)
	editor := attach(harness, []string{"a"})

	harness.session.Undo()
	editor.receive(protocol.TypeUndo, nil)
	harness.session.Redo()
	editor.receive(protocol.TypeRedo, nil)
	harness.session.Save(false)
	editor.receive(protocol.TypeSave, nil)
	harness.session.MoveCursor(3, 4)
	var position protocol.Position
	editor.receive(protocol.TypeCursor, &position)
	if position.Line != 3 || position.Column != 4 {
		t.Errorf("position = %+v", position)
	}
}

func TestEditorCursorAndStateReachThePage(t *testing.T) {
	harness := start(t, "a\n", nil)
	editor := attach(harness, []string{"a"})
	page, _ := harness.join()

	editor.send(protocol.Position{Type: protocol.TypeCursor, Line: 2, Column: 1})
	if cursor := next[protocol.Position](page); cursor.Type != protocol.TypeEditorCursor || cursor.Line != 2 {
		t.Errorf("cursor = %+v", cursor)
	}
	editor.send(protocol.Viewport{Type: protocol.TypeViewport, TopLine: 7})
	if viewport := next[protocol.Viewport](page); viewport.Type != protocol.TypeEditorViewport || viewport.TopLine != 7 {
		t.Errorf("viewport = %+v", viewport)
	}
	editor.send(protocol.BufferState{Type: protocol.TypeBufferState, Modified: true})
	if state := next[protocol.State](page); !state.Modified {
		t.Errorf("state = %+v", state)
	}
}

func TestEditorWithAnotherProtocolVersionIsRefused(t *testing.T) {
	harness := start(t, "a\n", nil)
	serverInput, editorOutput := io.Pipe()
	done := make(chan error, 1)
	go func() { done <- harness.session.ServeEditor(serverInput, io.Discard, "") }()
	if err := json.NewEncoder(editorOutput).Encode(protocol.Attach{Type: protocol.TypeAttach, ProtocolVersion: 99}); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if err == nil {
			t.Error("accepted")
		}
	case <-time.After(patience):
		t.Fatal("no answer")
	}
}
