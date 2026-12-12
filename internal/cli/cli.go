// Package cli implements lantern's commands.
package cli

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"github.com/nyactl/lantern/internal/configuration"
)

// Version is set at build time.
var Version = "development"

const usage = `lantern shows a text file rendered in the browser and saves edits back to it.

Usage:
  lantern open [options] FILE              open FILE in the browser
  lantern check [options] PATH...          render every diagram, report failures
  lantern update [options] RENDERER VERSION  download a renderer version for offline use
  lantern version                          print the version

Run "lantern COMMAND --help" for the options of a command.
`

type environment struct {
	input  io.Reader
	output io.Writer
	errors io.Writer
	logger *slog.Logger
}

// errUsage marks mistakes in the command line; they exit with status 2.
var errUsage = errors.New("usage")

// errFindings marks a completed check that found failures; the report has
// been printed already.
var errFindings = errors.New("findings")

// Run executes the command line and returns the process exit status.
func Run(arguments []string, input io.Reader, output, errorOutput io.Writer) int {
	env := environment{
		input:  input,
		output: output,
		errors: errorOutput,
		logger: slog.New(slog.NewTextHandler(errorOutput, &slog.HandlerOptions{Level: slog.LevelWarn})),
	}
	if len(arguments) == 0 {
		fmt.Fprint(errorOutput, usage)
		return 2
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	commands := map[string]func(context.Context, environment, []string) error{
		"open":   open,
		"check":  check,
		"update": update,
		"version": func(_ context.Context, env environment, _ []string) error {
			fmt.Fprintln(env.output, Version)
			return nil
		},
	}
	switch arguments[0] {
	case "help", "--help", "-h":
		fmt.Fprint(output, usage)
		return 0
	}
	command, known := commands[arguments[0]]
	if !known {
		fmt.Fprintf(errorOutput, "lantern: unknown command %q\n\n%s", arguments[0], usage)
		return 2
	}
	err := command(ctx, env, arguments[1:])
	switch {
	case err == nil, errors.Is(err, flag.ErrHelp):
		return 0
	case errors.Is(err, errFindings):
		return 1
	case errors.Is(err, errUsage):
		return 2
	default:
		fmt.Fprintf(errorOutput, "lantern: %v\n", err)
		return 1
	}
}

// commandLine is a flag set that accepts options before, between and after
// the positional arguments.
type commandLine struct {
	*flag.FlagSet
	configurationPath string
}

func newCommandLine(env environment, name, synopsis string) *commandLine {
	flags := flag.NewFlagSet(name, flag.ContinueOnError)
	flags.SetOutput(env.errors)
	flags.Usage = func() {
		fmt.Fprintf(env.errors, "Usage: lantern %s %s\n\nOptions:\n", name, synopsis)
		flags.PrintDefaults()
	}
	line := &commandLine{FlagSet: flags}
	flags.StringVar(&line.configurationPath, "configuration", configuration.DefaultPath(), "configuration `file`")
	return line
}

func (line *commandLine) parse(arguments []string) ([]string, error) {
	var positional []string
	for {
		if err := line.Parse(arguments); err != nil {
			if errors.Is(err, flag.ErrHelp) {
				return nil, err
			}
			return nil, errUsage
		}
		if line.NArg() == 0 {
			return positional, nil
		}
		positional = append(positional, line.Arg(0))
		arguments = line.Args()[1:]
	}
}

func (line *commandLine) fail(message string) error {
	fmt.Fprintf(line.Output(), "lantern %s: %s\n", line.Name(), message)
	line.Usage()
	return errUsage
}
