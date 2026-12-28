package cli

import (
	"context"
	"fmt"

	checker "github.com/nyactl/aun/internal/check"
	"github.com/nyactl/aun/internal/configuration"
	"github.com/nyactl/aun/internal/server"
	"github.com/nyactl/aun/internal/web"
)

func check(ctx context.Context, env environment, arguments []string) error {
	line := newCommandLine(env, "check", "[options] PATH...")
	chrome := line.String("chrome", "", "Chrome or Chromium `binary` to render with (default: the installed one)")
	fix := line.Bool("fix", false, "join the lines of hard-wrapped paragraphs and list items in the files")
	paths, err := line.parse(arguments)
	if err != nil {
		return err
	}
	if len(paths) == 0 {
		return line.fail("at least one PATH is needed")
	}
	loaded, err := configuration.Load(line.configurationPath)
	if err != nil {
		return err
	}
	files, err := checker.Files(paths)
	if err != nil {
		return err
	}
	chromePath, err := checker.FindChrome(*chrome)
	if err != nil {
		return err
	}

	// The check page is only for the browser started here.
	loaded.Server.BindAddress = "127.0.0.1"
	loaded.Server.Port = 0
	listening, err := server.Listen(server.Options{Configuration: loaded, Assets: web.Assets(), Logger: env.logger})
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	served := make(chan error, 1)
	go func() { served <- listening.Serve(ctx) }()

	summary, err := checker.Run(ctx, checker.Chrome(chromePath), listening.CheckAddress(), files, *fix, env.output)
	cancel()
	if serveErr := <-served; err == nil {
		err = serveErr
	}
	if err != nil {
		return err
	}
	fmt.Fprintf(env.errors, "aun check: %d of %d blocks in %d files failed%s\n",
		len(summary.Findings), summary.Blocks, summary.Files, hardWrapSummary(summary.HardWraps, *fix))
	if len(summary.Findings) > 0 {
		return errFindings
	}
	return nil
}

func hardWrapSummary(count int, fixed bool) string {
	switch {
	case count == 0:
		return ""
	case fixed:
		return fmt.Sprintf(", %d hard-wrapped texts joined", count)
	default:
		return fmt.Sprintf(", %d hard-wrapped texts (--fix joins them)", count)
	}
}
