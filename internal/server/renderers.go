package server

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/nyactl/lantern/internal/catalog"
	"github.com/nyactl/lantern/internal/configuration"
	"github.com/nyactl/lantern/internal/renderers"
)

const (
	renderTimeout   = 30 * time.Second
	downloadTimeout = 5 * time.Minute
	assetsPrefix    = "/renderer-assets/"
)

type cachedVersion struct {
	Version string `json:"version"`
	Base    string `json:"base"`
}

func cachedVersionOf(identifier, version string) cachedVersion {
	return cachedVersion{Version: version, Base: assetsPrefix + identifier + "/" + version + "/"}
}

func (server *Server) rendererRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/configuration", server.authenticated(http.HandlerFunc(server.configuration)))
	mux.Handle("GET /api/renderers/{identifier}/cached", server.authenticated(http.HandlerFunc(server.cachedRenderer)))
	mux.Handle("GET /api/renderers/{identifier}/versions", server.authenticated(http.HandlerFunc(server.rendererVersions)))
	mux.Handle("POST /api/renderers/{identifier}/versions", server.authenticated(http.HandlerFunc(server.downloadRenderer)))
	mux.Handle("POST /api/renderers/{identifier}/render", server.authenticated(http.HandlerFunc(server.renderRemotely)))
	mux.Handle("GET "+assetsPrefix, server.authenticated(
		http.StripPrefix(assetsPrefix, cacheForever(http.FileServerFS(server.cache.Files())))))
}

func writeJSON(writer http.ResponseWriter, value any) {
	writer.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(writer).Encode(value)
}

func (server *Server) configuration(writer http.ResponseWriter, _ *http.Request) {
	writeJSON(writer, server.options.Configuration)
}

func (server *Server) browserRenderer(writer http.ResponseWriter, request *http.Request) (catalog.Renderer, bool) {
	renderer, known := catalog.Find(request.PathValue("identifier"))
	if !known {
		http.Error(writer, "unknown renderer "+request.PathValue("identifier"), http.StatusNotFound)
	}
	return renderer, known
}

// cachedRenderer tells the page where a downloaded version is served.
func (server *Server) cachedRenderer(writer http.ResponseWriter, request *http.Request) {
	renderer, known := server.browserRenderer(writer, request)
	if !known {
		return
	}
	version, err := server.cache.Resolve(renderer.Identifier, request.URL.Query().Get("version"))
	if err != nil {
		http.Error(writer, err.Error(), http.StatusNotFound)
		return
	}
	writeJSON(writer, cachedVersionOf(renderer.Identifier, version))
}

func (server *Server) rendererVersions(writer http.ResponseWriter, request *http.Request) {
	renderer, known := server.browserRenderer(writer, request)
	if !known {
		return
	}
	versions := server.cache.Versions(renderer.Identifier)
	if versions == nil {
		versions = []string{}
	}
	writeJSON(writer, map[string][]string{"cached": versions})
}

// downloadRenderer fetches a version into the cache when the user asks the
// page for one that is not there yet, as the version comparison does.
func (server *Server) downloadRenderer(writer http.ResponseWriter, request *http.Request) {
	renderer, known := server.browserRenderer(writer, request)
	if !known {
		return
	}
	var wanted struct {
		Version string `json:"version"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(writer, request.Body, 1<<10)).Decode(&wanted); err != nil {
		http.Error(writer, "the request names no version", http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(request.Context(), downloadTimeout)
	defer cancel()
	version, err := server.cache.Download(ctx, renderer, wanted.Version)
	if err != nil {
		http.Error(writer, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(writer, cachedVersionOf(renderer.Identifier, version))
}

// renderRemotely passes a source on to the rendering server the
// configuration names for the renderer. The page never talks to that server
// itself, so its address stays out of the page and its policy stays closed.
func (server *Server) renderRemotely(writer http.ResponseWriter, request *http.Request) {
	identifier := request.PathValue("identifier")
	configured, known := server.options.Configuration.Renderers[identifier]
	if !known || configured.Source != configuration.SourceServer {
		http.Error(writer, "renderer "+identifier+" is not set up with a rendering server", http.StatusNotFound)
		return
	}
	var block struct {
		Source string `json:"source"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(writer, request.Body, maximumMessageBytes)).Decode(&block); err != nil {
		http.Error(writer, "the request carries no source", http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(request.Context(), renderTimeout)
	defer cancel()
	rendering, err := renderers.Render(ctx, http.DefaultClient, configured, identifier, block.Source)
	if err != nil {
		http.Error(writer, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(writer, rendering)
}
