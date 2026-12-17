//go:build light

package web

import "embed"

// The light build profile. It has a directory of its own, so that both
// profiles can be built side by side.
//
//go:embed all:dist-light
var distribution embed.FS

const directory = "dist-light"
