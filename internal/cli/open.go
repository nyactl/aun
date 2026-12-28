package cli

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"runtime"
	"strconv"

	"golang.org/x/sync/errgroup"

	"github.com/nyactl/aun/internal/configuration"
	"github.com/nyactl/aun/internal/server"
	"github.com/nyactl/aun/internal/session"
	"github.com/nyactl/aun/internal/web"
)

func open(ctx context.Context, env environment, arguments []string) error {
	line := newCommandLine(env, "open", "[options] FILE")
	editor := line.Bool("editor", false, "speak the editor protocol on standard input and output")
	noBrowser := line.Bool("no-browser", false, "print the address instead of opening the browser")
	var port *int
	line.Func("port", "`port` to listen on instead of the configured one; 0 takes any free port", func(value string) error {
		number, err := strconv.Atoi(value)
		if err != nil || number < 0 {
			return errors.New("not a port number")
		}
		port = &number
		return nil
	})
	bindAddress := line.String("bind-address", "", "IP `address` to listen on (default: 127.0.0.1)")
	positional, err := line.parse(arguments)
	if err != nil {
		return err
	}
	if len(positional) != 1 {
		return line.fail("exactly one FILE is needed")
	}

	loaded, err := configuration.Load(line.configurationPath)
	if err != nil {
		return err
	}
	if port != nil {
		loaded.Server.Port = *port
	}
	if *bindAddress != "" {
		loaded.Server.BindAddress = *bindAddress
	}

	documentSession, err := session.Open(positional[0], loaded, env.logger)
	if err != nil {
		return err
	}
	listening, err := server.Listen(server.Options{
		Configuration: loaded,
		Session:       documentSession,
		Assets:        web.Assets(),
		Logger:        env.logger,
	})
	if err != nil {
		return err
	}

	group, ctx := errgroup.WithContext(ctx)
	group.Go(func() error { return documentSession.Run(ctx) })
	group.Go(func() error { return listening.Serve(ctx) })
	if *editor {
		group.Go(func() error {
			if err := documentSession.ServeEditor(env.input, env.output, listening.Address()); err != nil {
				return err
			}
			return errEditorClosed
		})
	} else {
		fmt.Fprintln(env.output, listening.Address())
	}
	if loaded.Server.OpenBrowser && !*noBrowser {
		if err := openBrowser(listening.Address()); err != nil {
			env.logger.Warn("opening the browser failed; open the address by hand", "error", err)
		}
	}
	if err := group.Wait(); !errors.Is(err, errEditorClosed) {
		return err
	}
	return nil
}

// errEditorClosed ends the session when the editor closes its side of the
// protocol: without the editor there is nothing left to keep in step.
var errEditorClosed = errors.New("the editor closed the connection")

func openBrowser(address string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", address)
	case "linux":
		cmd = exec.Command("xdg-open", address)
	default:
		return errors.New("no known way to open a browser on " + runtime.GOOS)
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	// Collected once it exits: aun lives on, and an opener left uncollected stays a zombie.
	go cmd.Wait()
	return nil
}
