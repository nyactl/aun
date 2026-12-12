// Package protocol defines the messages lantern exchanges with the browser
// page (JSON over a WebSocket) and with an attached editor (JSON lines over
// standard input and output). Both sides check Version before anything else.
package protocol

import (
	"encoding/json"
	"fmt"

	"github.com/nyactl/lantern/internal/textlines"
)

// Version changes whenever a message changes in a way older peers cannot read.
const Version = 1

// Envelope is the part every message shares; Type selects the payload.
type Envelope struct {
	Type string `json:"type"`
}

// Decode reads the type of a raw message.
func Decode(raw []byte) (string, error) {
	var envelope Envelope
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return "", fmt.Errorf("malformed message: %w", err)
	}
	if envelope.Type == "" {
		return "", fmt.Errorf("message without a type")
	}
	return envelope.Type, nil
}

// Origin names who caused a change of the shared text.
type Origin string

const (
	OriginBrowser Origin = "browser"
	OriginEditor  Origin = "editor"
	OriginDisk    Origin = "disk"
)

// DocumentKind decides whether the page offers the Markdown live preview.
type DocumentKind string

const (
	KindMarkdown DocumentKind = "markdown"
	KindText     DocumentKind = "text"
)

// Messages from the server to the browser.
const (
	TypeWelcome        = "welcome"
	TypeChanged        = "changed"
	TypeEditAccepted   = "editAccepted"
	TypeEditRejected   = "editRejected"
	TypeState          = "state"
	TypeEditorCursor   = "editorCursor"
	TypeEditorViewport = "editorViewport"
	TypeNotification   = "notification"
)

type Document struct {
	Path     string       `json:"path"`
	Name     string       `json:"name"`
	Kind     DocumentKind `json:"kind"`
	Revision int          `json:"revision"`
	Text     string       `json:"text"`
}

type State struct {
	Type           string `json:"type"`
	Modified       bool   `json:"modified"`
	EditorAttached bool   `json:"editorAttached"`
	DiskConflict   bool   `json:"diskConflict"`
}

type Welcome struct {
	Type            string          `json:"type"`
	ProtocolVersion int             `json:"protocolVersion"`
	Document        Document        `json:"document"`
	State           State           `json:"state"`
	Configuration   json.RawMessage `json:"configuration"`
}

type Changed struct {
	Type         string           `json:"type"`
	BaseRevision int              `json:"baseRevision"`
	Revision     int              `json:"revision"`
	Hunks        []textlines.Hunk `json:"hunks"`
	Origin       Origin           `json:"origin"`
}

// EditAccepted answers an Edit. Hunks turn the text the browser sent into the
// text at Revision; they are empty unless someone else changed the text too.
type EditAccepted struct {
	Type           string           `json:"type"`
	EditIdentifier int              `json:"editIdentifier"`
	Revision       int              `json:"revision"`
	Hunks          []textlines.Hunk `json:"hunks"`
}

// EditRejected answers an Edit that conflicts with a concurrent change.
// Resolution turns the text the browser sent into the merge that keeps the
// browser's side of every conflict, for the user to accept or discard.
type EditRejected struct {
	Type           string           `json:"type"`
	EditIdentifier int              `json:"editIdentifier"`
	Revision       int              `json:"revision"`
	Resolution     []textlines.Hunk `json:"resolution"`
}

type Position struct {
	Type   string `json:"type"`
	Line   int    `json:"line"`
	Column int    `json:"column"`
}

type Viewport struct {
	Type    string `json:"type"`
	TopLine int    `json:"topLine"`
}

type Notification struct {
	Type    string `json:"type"`
	Level   string `json:"level"`
	Message string `json:"message"`
}

// Messages from the browser to the server.
const (
	TypeEdit   = "edit"
	TypeSave   = "save"
	TypeReload = "reload"
	TypeUndo   = "undo"
	TypeRedo   = "redo"
	TypeCursor = "cursor"
)

type Edit struct {
	Type           string           `json:"type"`
	EditIdentifier int              `json:"editIdentifier"`
	BaseRevision   int              `json:"baseRevision"`
	Hunks          []textlines.Hunk `json:"hunks"`
}

// Save writes the shared text to the file. Force overwrites a file that
// changed on disk in a way that conflicts with unsaved edits.
type Save struct {
	Type  string `json:"type"`
	Force bool   `json:"force"`
}

// Messages from the editor to the server.
const (
	TypeAttach         = "attach"
	TypeBufferChanged  = "bufferChanged"
	TypeBufferReplaced = "bufferReplaced"
	TypeBufferState    = "bufferState"
	TypePatchApplied   = "patchApplied"
	TypePatchRejected  = "patchRejected"
	TypeViewport       = "viewport"
)

// Attach is the editor's first message: the buffer as it stands.
type Attach struct {
	Type            string   `json:"type"`
	ProtocolVersion int      `json:"protocolVersion"`
	Tick            int      `json:"tick"`
	Lines           []string `json:"lines"`
	Modified        bool     `json:"modified"`
}

// BufferChanged reports one change of the buffer. LineCount is the buffer's
// length afterwards, so the server notices when its mirror has drifted.
// PatchIdentifier is set when the change is part of the server's own
// ApplyPatch, which the editor concludes with PatchApplied.
type BufferChanged struct {
	Type            string         `json:"type"`
	Tick            int            `json:"tick"`
	Hunk            textlines.Hunk `json:"hunk"`
	LineCount       int            `json:"lineCount"`
	PatchIdentifier int            `json:"patchIdentifier"`
}

type BufferReplaced struct {
	Type  string   `json:"type"`
	Tick  int      `json:"tick"`
	Lines []string `json:"lines"`
}

type BufferState struct {
	Type     string `json:"type"`
	Modified bool   `json:"modified"`
}

type PatchApplied struct {
	Type            string `json:"type"`
	PatchIdentifier int    `json:"patchIdentifier"`
}

// PatchRejected reports that the buffer's change tick was not the expected
// one. Tick is the current one, because a tick can advance without a change
// of lines that the server would have heard about.
type PatchRejected struct {
	Type            string `json:"type"`
	PatchIdentifier int    `json:"patchIdentifier"`
	Tick            int    `json:"tick"`
}

// Messages from the server to the editor. Undo, redo, save and cursor reuse
// the browser message types.
const (
	TypeReady         = "ready"
	TypeApplyPatch    = "applyPatch"
	TypeRequestBuffer = "requestBuffer"
	TypeCheckTime     = "checkTime"
)

type Ready struct {
	Type            string `json:"type"`
	ProtocolVersion int    `json:"protocolVersion"`
	Address         string `json:"address"`
}

// ApplyPatch asks the editor to change its buffer. The editor applies the
// hunks only while its change tick still equals ExpectedTick.
type ApplyPatch struct {
	Type            string           `json:"type"`
	PatchIdentifier int              `json:"patchIdentifier"`
	ExpectedTick    int              `json:"expectedTick"`
	Hunks           []textlines.Hunk `json:"hunks"`
}
