// Package catalog lists the renderers that run in the browser. The frontend
// reads the same file, so both sides agree on names, packages and languages.
package catalog

import (
	_ "embed"
	"encoding/json"
)

// Renderer describes a browser renderer and the npm package it loads.
type Renderer struct {
	Identifier string   `json:"identifier"`
	Package    string   `json:"package"`
	Entry      string   `json:"entry"`
	Stylesheet string   `json:"stylesheet,omitempty"`
	Languages  []string `json:"languages"`
	// Themes lists the looks the renderer can draw in; the first is the default.
	Themes []string `json:"themes,omitempty"`
}

//go:embed renderers.json
var renderersFile []byte

// Renderers returns the catalog in file order.
func Renderers() []Renderer {
	var renderers []Renderer
	if err := json.Unmarshal(renderersFile, &renderers); err != nil {
		panic("catalog: renderers.json is embedded at build time and must parse: " + err.Error())
	}
	return renderers
}

// Find returns the browser renderer with the given identifier.
func Find(identifier string) (Renderer, bool) {
	for _, renderer := range Renderers() {
		if renderer.Identifier == identifier {
			return renderer, true
		}
	}
	return Renderer{}, false
}
