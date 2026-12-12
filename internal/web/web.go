// Package web holds the built frontend, embedded into the binary.
package web

import (
	"embed"
	"io/fs"
)

//go:embed all:dist
var distribution embed.FS

// Assets returns the frontend files as the page requests them.
func Assets() fs.FS {
	assets, err := fs.Sub(distribution, "dist")
	if err != nil {
		panic("web: the embedded distribution directory is missing: " + err.Error())
	}
	return assets
}
