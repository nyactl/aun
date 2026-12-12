package server

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/nyactl/lantern/internal/protocol"
)

// outgoingCapacity is how many messages may wait for a page that reads
// slowly before the server drops the connection; the page then reconnects
// and starts from the current text.
const outgoingCapacity = 1000

const maximumMessageBytes = 64 << 20

type page struct {
	outgoing chan any
	overflow context.CancelFunc
}

func (page *page) Deliver(message any) {
	select {
	case page.outgoing <- message:
	default:
		page.overflow()
	}
}

func (server *Server) socket(writer http.ResponseWriter, request *http.Request) {
	connection, err := websocket.Accept(writer, request, nil)
	if err != nil {
		server.options.Logger.Warn("websocket handshake failed", "error", err)
		return
	}
	defer connection.CloseNow()
	connection.SetReadLimit(maximumMessageBytes)

	ctx, cancel := context.WithCancel(request.Context())
	defer cancel()
	client := &page{outgoing: make(chan any, outgoingCapacity), overflow: cancel}
	documentSession := server.options.Session
	documentSession.Join(client)
	defer documentSession.Leave(client)

	go func() {
		defer cancel()
		for {
			select {
			case <-ctx.Done():
				return
			case message := <-client.outgoing:
				if err := wsjson.Write(ctx, connection, message); err != nil {
					return
				}
			}
		}
	}()

	for {
		_, raw, err := connection.Read(ctx)
		if err != nil {
			return
		}
		if err := server.dispatch(client, raw); err != nil {
			server.options.Logger.Warn("dropping a page that broke the protocol", "error", err)
			connection.Close(websocket.StatusPolicyViolation, "protocol error")
			return
		}
	}
}

func (server *Server) dispatch(client *page, raw []byte) error {
	messageType, err := protocol.Decode(raw)
	if err != nil {
		return err
	}
	documentSession := server.options.Session
	switch messageType {
	case protocol.TypeEdit:
		var edit protocol.Edit
		if err := json.Unmarshal(raw, &edit); err != nil {
			return err
		}
		documentSession.Edit(client, edit)
	case protocol.TypeSave:
		var save protocol.Save
		if err := json.Unmarshal(raw, &save); err != nil {
			return err
		}
		documentSession.Save(save.Force)
	case protocol.TypeReload:
		documentSession.Reload()
	case protocol.TypeUndo:
		documentSession.Undo()
	case protocol.TypeRedo:
		documentSession.Redo()
	case protocol.TypeCursor:
		var position protocol.Position
		if err := json.Unmarshal(raw, &position); err != nil {
			return err
		}
		documentSession.MoveCursor(position.Line, position.Column)
	}
	return nil
}

var imageExtensions = []string{".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg", ".bmp", ".ico"}

// documentFile serves images a document refers to by relative path. Only
// image files below the document's directory are served; the root keeps
// symbolic links from leading out of it.
func (server *Server) documentFile(writer http.ResponseWriter, request *http.Request) {
	relative := strings.TrimPrefix(request.URL.Path, "/files/")
	if !filepath.IsLocal(relative) || !slices.Contains(imageExtensions, strings.ToLower(filepath.Ext(relative))) {
		http.NotFound(writer, request)
		return
	}
	// An SVG file is a document that could carry scripts; this header keeps
	// it inert even when someone opens the image address directly.
	writer.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'")
	writer.Header().Set("X-Content-Type-Options", "nosniff")
	root, err := os.OpenRoot(filepath.Dir(server.options.Session.Path()))
	if err != nil {
		http.NotFound(writer, request)
		return
	}
	defer root.Close()
	file, err := root.Open(relative)
	if err != nil {
		http.NotFound(writer, request)
		return
	}
	defer file.Close()
	information, err := file.Stat()
	if err != nil || information.IsDir() {
		http.NotFound(writer, request)
		return
	}
	http.ServeContent(writer, request, information.Name(), information.ModTime(), file)
}
