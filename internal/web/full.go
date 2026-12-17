//go:build !light

package web

import "embed"

// The full build profile, which is what a build without tags embeds.
//
//go:embed all:dist
var distribution embed.FS

const directory = "dist"
