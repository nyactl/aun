package renderers

import (
	"context"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"github.com/nyactl/lantern/internal/configuration"
)

// Rendering is a rendering server's answer: the picture, or its complaint
// about the source.
type Rendering struct {
	Markup  string   `json:"markup,omitempty"`
	Failure *Failure `json:"failure,omitempty"`
}

type Failure struct {
	Message string `json:"message"`
	Line    int    `json:"line,omitempty"`
}

const maximumRenderingBytes = 32 << 20

var linePattern = regexp.MustCompile(`(?i)\bline:?\s*(\d+)`)

// Render sends a source to the rendering server configured for a renderer.
// identifier is the diagram type as Kroki names it. An error means the
// server could not be asked; a complaint about the source is a Failure.
func Render(ctx context.Context, client *http.Client, configured configuration.Renderer, identifier, source string) (Rendering, error) {
	base := strings.TrimRight(configured.URL, "/")
	var request *http.Request
	var err error
	if configured.ServerProtocol == configuration.ServerProtocolPlantUML {
		// "~h" announces hexadecimal source, which every PlantUML server
		// reads and which needs no compression scheme of its own here.
		request, err = http.NewRequestWithContext(ctx, http.MethodGet, base+"/svg/~h"+hex.EncodeToString([]byte(source)), nil)
	} else {
		request, err = http.NewRequestWithContext(ctx, http.MethodPost,
			base+"/"+url.PathEscape(identifier)+"/svg", strings.NewReader(source))
		if request != nil {
			request.Header.Set("Content-Type", "text/plain; charset=utf-8")
			request.Header.Set("Accept", "image/svg+xml")
		}
	}
	if err != nil {
		return Rendering{}, err
	}
	response, err := client.Do(request)
	if err != nil {
		return Rendering{}, fmt.Errorf("the rendering server at %s cannot be reached: %w", request.URL.Host, err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, maximumRenderingBytes))
	if err != nil {
		return Rendering{}, err
	}

	if message := response.Header.Get("X-PlantUML-Diagram-Error"); message != "" {
		line, _ := strconv.Atoi(response.Header.Get("X-PlantUML-Diagram-Error-Line"))
		return Rendering{Failure: &Failure{Message: message, Line: line}}, nil
	}
	switch {
	case response.StatusCode == http.StatusOK:
		return Rendering{Markup: string(body)}, nil
	case response.StatusCode == http.StatusBadRequest:
		message := strings.TrimSpace(string(body))
		failure := &Failure{Message: message}
		if match := linePattern.FindStringSubmatch(message); match != nil {
			failure.Line, _ = strconv.Atoi(match[1])
		}
		return Rendering{Failure: failure}, nil
	default:
		return Rendering{}, fmt.Errorf("the rendering server at %s answered %s", request.URL.Host, response.Status)
	}
}
