package server

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/nyactl/aun/internal/document"
	"github.com/nyactl/aun/internal/history"
)

const historyTimeout = 10 * time.Second

func (server *Server) historyRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/history/revisions", server.authenticated(http.HandlerFunc(server.revisions)))
	mux.Handle("GET /api/history/content", server.authenticated(http.HandlerFunc(server.revisionContent)))
	mux.Handle("GET /api/history/disk", server.authenticated(http.HandlerFunc(server.diskContent)))
}

func writeHistoryError(writer http.ResponseWriter, err error) {
	status := http.StatusInternalServerError
	if errors.Is(err, history.ErrNoRepository) || errors.Is(err, history.ErrUnknownRevision) {
		status = http.StatusNotFound
	}
	http.Error(writer, err.Error(), status)
}

func (server *Server) revisions(writer http.ResponseWriter, request *http.Request) {
	ctx, cancel := context.WithTimeout(request.Context(), historyTimeout)
	defer cancel()
	revisions, err := history.Revisions(ctx, server.options.Session.Path())
	if err != nil {
		writeHistoryError(writer, err)
		return
	}
	writeJSON(writer, map[string][]history.Revision{"revisions": revisions})
}

func (server *Server) revisionContent(writer http.ResponseWriter, request *http.Request) {
	ctx, cancel := context.WithTimeout(request.Context(), historyTimeout)
	defer cancel()
	content, err := history.Content(ctx, server.options.Session.Path(), request.URL.Query().Get("revision"))
	if err != nil {
		writeHistoryError(writer, err)
		return
	}
	writeJSON(writer, map[string]string{"content": content})
}

// diskContent returns the file as it is on disk now, which differs from the
// session's text while there are unsaved changes.
func (server *Server) diskContent(writer http.ResponseWriter, _ *http.Request) {
	content, err := document.Read(server.options.Session.Path())
	if err != nil {
		http.Error(writer, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(writer, map[string]string{"content": content})
}
