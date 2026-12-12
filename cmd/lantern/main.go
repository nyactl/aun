// Command lantern shows a text file rendered in the browser and saves the
// edits made there back to the file.
package main

import (
	"os"

	"github.com/nyactl/lantern/internal/cli"
)

func main() {
	os.Exit(cli.Run(os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}
