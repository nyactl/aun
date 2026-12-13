// Package server serves the page, its WebSocket and the helper endpoints
// renderers need. It answers only requests that carry the session token.
package server

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/nyactl/aun/internal/configuration"
	"github.com/nyactl/aun/internal/renderers"
	"github.com/nyactl/aun/internal/session"
)

type Options struct {
	Configuration configuration.Configuration
	// Session is nil when the server only renders, as for "aun check".
	Session *session.Session
	Assets  fs.FS
	Logger  *slog.Logger
}

type Server struct {
	options  Options
	token    string
	listener net.Listener
	handler  http.Handler
	cache    renderers.Cache
}

// Listen binds the configured address. The server answers once Serve runs.
func Listen(options Options) (*Server, error) {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return nil, err
	}
	cacheDirectory, err := options.Configuration.CacheDirectory()
	if err != nil {
		return nil, err
	}
	cache := renderers.Cache{Directory: cacheDirectory, RegistryURL: options.Configuration.Resolver.RegistryURL}
	address := net.JoinHostPort(options.Configuration.Server.BindAddress, strconv.Itoa(options.Configuration.Server.Port))
	listener, err := net.Listen("tcp", address)
	if err != nil {
		return nil, err
	}
	server := &Server{options: options, token: hex.EncodeToString(secret), listener: listener, cache: cache}
	server.handler = server.routes()
	return server, nil
}

// Address returns the URL that opens the page, token included.
func (server *Server) Address() string {
	return server.addressOf("/")
}

func (server *Server) addressOf(path string) string {
	return fmt.Sprintf("http://%s%s?token=%s", server.listener.Addr().String(), path, server.token)
}

// CheckAddress returns the URL of the page "aun check" drives.
func (server *Server) CheckAddress() string {
	return server.addressOf("/check.html")
}

func (server *Server) Serve(ctx context.Context) error {
	httpServer := &http.Server{Handler: server.handler, ReadHeaderTimeout: 10 * time.Second}
	stopped := make(chan struct{})
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		if err := httpServer.Shutdown(shutdown); err != nil {
			httpServer.Close()
		}
		close(stopped)
	}()
	err := httpServer.Serve(server.listener)
	if errors.Is(err, http.ErrServerClosed) {
		<-stopped
		return nil
	}
	return err
}

func (server *Server) routes() http.Handler {
	mux := http.NewServeMux()
	static := http.FileServerFS(server.options.Assets)
	mux.Handle("GET /assets/", cacheForever(static))
	mux.Handle("GET /", server.page(static))
	server.rendererRoutes(mux)
	if server.options.Session != nil {
		mux.Handle("GET /api/socket", server.authenticated(http.HandlerFunc(server.socket)))
		mux.Handle("GET /files/", server.authenticated(http.HandlerFunc(server.documentFile)))
		server.historyRoutes(mux)
	}
	return server.localOnly(mux)
}

// localOnly refuses requests addressed to a host name other than localhost.
// A page on another site can make the browser resolve its own name to
// 127.0.0.1, but it cannot make the browser send an IP address as the host.
func (server *Server) localOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		host := request.Host
		if name, _, err := net.SplitHostPort(host); err == nil {
			host = name
		}
		if host != "localhost" && net.ParseIP(strings.Trim(host, "[]")) == nil {
			http.Error(writer, "unexpected host", http.StatusForbidden)
			return
		}
		next.ServeHTTP(writer, request)
	})
}

func (server *Server) cookieName() string {
	_, port, _ := net.SplitHostPort(server.listener.Addr().String())
	return "aun-session-" + port
}

func (server *Server) tokenMatches(candidate string) bool {
	return subtle.ConstantTimeCompare([]byte(candidate), []byte(server.token)) == 1
}

func (server *Server) hasSession(request *http.Request) bool {
	cookie, err := request.Cookie(server.cookieName())
	return err == nil && server.tokenMatches(cookie.Value)
}

func (server *Server) authenticated(next http.Handler) http.Handler {
	return http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if !server.hasSession(request) {
			http.Error(writer, "missing or wrong session token", http.StatusUnauthorized)
			return
		}
		next.ServeHTTP(writer, request)
	})
}

// page serves the HTML documents. The token arrives once in the address,
// moves into a cookie the page's scripts cannot read, and the browser is
// sent on to the clean address so the token does not stay in its history.
func (server *Server) page(static http.Handler) http.Handler {
	return http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if token := request.URL.Query().Get("token"); token != "" {
			if !server.tokenMatches(token) {
				http.Error(writer, "missing or wrong session token", http.StatusUnauthorized)
				return
			}
			http.SetCookie(writer, &http.Cookie{
				Name:     server.cookieName(),
				Value:    server.token,
				Path:     "/",
				HttpOnly: true,
				SameSite: http.SameSiteStrictMode,
			})
			http.Redirect(writer, request, request.URL.Path, http.StatusSeeOther)
			return
		}
		if !server.hasSession(request) {
			http.Error(writer, "missing or wrong session token", http.StatusUnauthorized)
			return
		}
		writer.Header().Set("Content-Security-Policy", server.contentSecurityPolicy())
		writer.Header().Set("Cache-Control", "no-store")
		writer.Header().Set("Referrer-Policy", "no-referrer")
		writer.Header().Set("X-Content-Type-Options", "nosniff")
		if request.URL.Path == "/" {
			server.document(writer, request)
			return
		}
		static.ServeHTTP(writer, request)
	})
}

// themeCookie is where the page keeps the theme chosen in it. A cookie, not
// the browser's local storage, because every run listens on another port
// and local storage belongs to one port only.
const themeCookie = "aun-theme"

// document serves the page with its theme already written into it, so that
// the very first paint has the right colours: the theme chosen in the page
// earlier, or else the configured one.
func (server *Server) document(writer http.ResponseWriter, request *http.Request) {
	page, err := fs.ReadFile(server.options.Assets, "index.html")
	if err != nil {
		http.Error(writer, "the page is missing from this build", http.StatusInternalServerError)
		return
	}
	theme := server.options.Configuration.Editor.Theme
	if cookie, err := request.Cookie(themeCookie); err == nil && slices.Contains(configuration.Themes, cookie.Value) {
		theme = cookie.Value
	}
	writer.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = writer.Write(bytes.Replace(page, []byte("<html"), []byte(`<html data-theme-mode="`+theme+`"`), 1))
}

// contentSecurityPolicy keeps the page from loading anything from outside
// unless the configuration asks for it, and from running markup that a
// document or a diagram smuggles in.
func (server *Server) contentSecurityPolicy() string {
	loaded := server.options.Configuration
	scripts := []string{"'self'", "'wasm-unsafe-eval'"}
	connections := []string{"'self'"}
	for _, renderer := range loaded.Renderers {
		if renderer.Source != configuration.SourceCDN {
			continue
		}
		if origin, err := url.Parse(loaded.Resolver.CDNURL); err == nil {
			source := origin.Scheme + "://" + origin.Host
			scripts = append(scripts, source)
			connections = append(connections, source)
		}
		break
	}
	images := "'self' data: blob:"
	if loaded.Editor.RemoteImages {
		images += " https: http:"
	}
	return strings.Join([]string{
		"default-src 'self'",
		"script-src " + strings.Join(scripts, " "),
		"style-src 'self' 'unsafe-inline'",
		"img-src " + images,
		"font-src 'self' data:",
		"connect-src " + strings.Join(connections, " "),
		"worker-src 'self' blob:",
		"object-src 'none'",
		"base-uri 'none'",
		"frame-ancestors 'none'",
	}, "; ")
}

func cacheForever(next http.Handler) http.Handler {
	return http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		writer.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		next.ServeHTTP(writer, request)
	})
}
