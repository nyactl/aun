package session

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"

	"github.com/nyactl/lantern/internal/protocol"
	"github.com/nyactl/lantern/internal/textlines"
)

// maximumPatchAttempts bounds how often an edit is merged again after the
// editor's buffer moved on before the patch arrived.
const maximumPatchAttempts = 3

// maximumMessageBytes bounds one line of the editor protocol; a whole buffer
// travels in one message when the editor attaches.
const maximumMessageBytes = 256 << 20

// editorLink is the attached editor. Its buffer is the shared text: lines
// here are the buffer's lines followed by one empty line, because a buffer
// of n lines is a text that ends with a line break.
type editorLink struct {
	output              *json.Encoder
	tick                int
	nextPatchIdentifier int
	failed              func(error)
}

func (editor *editorLink) send(message any) {
	if err := editor.output.Encode(message); err != nil {
		editor.failed(err)
	}
}

func textOfBuffer(buffer []string) []string {
	lines := make([]string, len(buffer)+1)
	copy(lines, buffer)
	return lines
}

func bufferOfText(lines []string) []string {
	if last := len(lines) - 1; last >= 0 && lines[last] == "" {
		return lines[:last]
	}
	return lines
}

// ServeEditor attaches the editor that speaks the editor protocol on input
// and output, and returns when the editor closes its side or breaks the
// protocol. address is where the editor finds the page.
func (session *Session) ServeEditor(input io.Reader, output io.Writer, address string) error {
	scanner := bufio.NewScanner(input)
	scanner.Buffer(make([]byte, 0, 64<<10), maximumMessageBytes)
	failures := make(chan error, 1)
	attached := false
	for scanner.Scan() {
		raw := append([]byte(nil), scanner.Bytes()...)
		messageType, err := protocol.Decode(raw)
		if err != nil {
			return err
		}
		if !attached {
			if messageType != protocol.TypeAttach {
				return fmt.Errorf("the editor's first message must be %q, not %q", protocol.TypeAttach, messageType)
			}
			var attach protocol.Attach
			if err := json.Unmarshal(raw, &attach); err != nil {
				return err
			}
			if attach.ProtocolVersion != protocol.Version {
				return fmt.Errorf("the editor plugin speaks protocol version %d, this lantern speaks %d; update the older one",
					attach.ProtocolVersion, protocol.Version)
			}
			session.post(func() { session.attachEditor(attach, output, address, failures) })
			attached = true
			continue
		}
		handle, err := session.editorHandler(messageType, raw)
		if err != nil {
			return err
		}
		select {
		case err := <-failures:
			return err
		default:
		}
		session.post(handle)
	}
	return scanner.Err()
}

func (session *Session) attachEditor(attach protocol.Attach, output io.Writer, address string, failures chan<- error) {
	session.editor = &editorLink{
		output: json.NewEncoder(output),
		tick:   attach.Tick,
		failed: func(err error) {
			select {
			case failures <- err:
			default:
			}
		},
	}
	session.commit(textOfBuffer(attach.Lines), protocol.OriginEditor, nil)
	session.modified = attach.Modified
	session.broadcastState()
	session.editor.send(protocol.Ready{
		Type:            protocol.TypeReady,
		ProtocolVersion: protocol.Version,
		Address:         address,
	})
}

func decode[Message any](raw []byte) (Message, error) {
	var message Message
	err := json.Unmarshal(raw, &message)
	return message, err
}

func (session *Session) editorHandler(messageType string, raw []byte) (func(), error) {
	switch messageType {
	case protocol.TypeBufferChanged:
		message, err := decode[protocol.BufferChanged](raw)
		return func() { session.bufferChanged(message) }, err
	case protocol.TypeBufferReplaced:
		message, err := decode[protocol.BufferReplaced](raw)
		return func() {
			session.editor.tick = message.Tick
			session.commit(textOfBuffer(message.Lines), protocol.OriginEditor, nil)
		}, err
	case protocol.TypeBufferState:
		message, err := decode[protocol.BufferState](raw)
		return func() { session.setModified(message.Modified) }, err
	case protocol.TypePatchApplied:
		message, err := decode[protocol.PatchApplied](raw)
		return func() { session.patchApplied(message.PatchIdentifier) }, err
	case protocol.TypePatchRejected:
		message, err := decode[protocol.PatchRejected](raw)
		return func() { session.patchRejected(message) }, err
	case protocol.TypeCursor:
		message, err := decode[protocol.Position](raw)
		message.Type = protocol.TypeEditorCursor
		return func() { session.broadcast(message) }, err
	case protocol.TypeViewport:
		message, err := decode[protocol.Viewport](raw)
		message.Type = protocol.TypeEditorViewport
		return func() { session.broadcast(message) }, err
	}
	return nil, errors.New("unknown editor message type " + messageType)
}

func (session *Session) bufferChanged(message protocol.BufferChanged) {
	buffer, err := textlines.Apply(bufferOfText(session.lines), []textlines.Hunk{message.Hunk})
	if err != nil || len(buffer) != message.LineCount {
		session.logger.Warn("the buffer mirror drifted, asking the editor for the whole buffer")
		session.editor.send(protocol.Envelope{Type: protocol.TypeRequestBuffer})
		return
	}
	session.editor.tick = message.Tick
	if session.applied != nil && message.PatchIdentifier == session.applied.patchIdentifier {
		session.commit(textOfBuffer(buffer), protocol.OriginBrowser, session.applied.from)
		return
	}
	session.commit(textOfBuffer(buffer), protocol.OriginEditor, nil)
}

// advanceQueue hands the next browser edit to the editor. One patch is under
// way at a time, so each is computed against a buffer the server has seen.
func (session *Session) advanceQueue() {
	for session.applied == nil && len(session.queue) > 0 {
		pending := session.queue[0]
		session.queue = session.queue[1:]
		mine, merged, accepted := session.mergeEdit(pending)
		if !accepted {
			continue
		}
		hunks := textlines.Difference(bufferOfText(session.lines), bufferOfText(merged))
		if len(hunks) == 0 {
			session.accept(pending, mine)
			continue
		}
		session.editor.nextPatchIdentifier++
		pending.mine = mine
		pending.patchIdentifier = session.editor.nextPatchIdentifier
		session.applied = pending
		session.editor.send(protocol.ApplyPatch{
			Type:            protocol.TypeApplyPatch,
			PatchIdentifier: pending.patchIdentifier,
			ExpectedTick:    session.editor.tick,
			Hunks:           hunks,
		})
	}
}

func (session *Session) patchApplied(patchIdentifier int) {
	pending := session.applied
	if pending == nil || pending.patchIdentifier != patchIdentifier {
		return
	}
	session.applied = nil
	session.accept(pending, pending.mine)
	session.scheduleSave()
	session.advanceQueue()
}

// patchRejected means the buffer changed before the patch arrived. Those
// changes have reached the server by now, so the edit is merged once more.
func (session *Session) patchRejected(message protocol.PatchRejected) {
	pending := session.applied
	if pending == nil || pending.patchIdentifier != message.PatchIdentifier {
		return
	}
	session.applied = nil
	session.editor.tick = message.Tick
	pending.attempts++
	if pending.attempts >= maximumPatchAttempts {
		if mine, merged, mergeable := session.mergeEdit(pending); mergeable {
			session.reject(pending, textlines.Difference(mine, merged))
		}
	} else {
		session.queue = append([]*pendingEdit{pending}, session.queue...)
	}
	session.advanceQueue()
}
