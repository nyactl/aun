// Package cli implements lantern's commands.
package cli

import (
	"fmt"
	"io"
)

// Version is set at build time.
var Version = "development"

const usage = `lantern shows a text file rendered in the browser and saves edits back to it.

Usage:
  lantern version    print the version
`

// Run executes the command line and returns the process exit status.
func Run(arguments []string, _ io.Reader, output, errorOutput io.Writer) int {
	if len(arguments) == 1 && arguments[0] == "version" {
		fmt.Fprintln(output, Version)
		return 0
	}
	fmt.Fprint(errorOutput, usage)
	return 2
}
