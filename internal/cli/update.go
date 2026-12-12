package cli

import (
	"context"
	"fmt"
	"strings"

	"github.com/nyactl/lantern/internal/catalog"
	"github.com/nyactl/lantern/internal/configuration"
	"github.com/nyactl/lantern/internal/renderers"
)

func update(ctx context.Context, env environment, arguments []string) error {
	line := newCommandLine(env, "update", "[options] RENDERER VERSION")
	positional, err := line.parse(arguments)
	if err != nil {
		return err
	}
	if len(positional) != 2 {
		return line.fail("a RENDERER and a VERSION (or \"latest\") are needed")
	}
	renderer, known := catalog.Find(positional[0])
	if !known {
		var names []string
		for _, entry := range catalog.Renderers() {
			names = append(names, entry.Identifier)
		}
		return line.fail(fmt.Sprintf("unknown renderer %q; the renderers are %s", positional[0], strings.Join(names, ", ")))
	}
	loaded, err := configuration.Load(line.configurationPath)
	if err != nil {
		return err
	}
	directory, err := loaded.CacheDirectory()
	if err != nil {
		return err
	}
	cache := renderers.Cache{Directory: directory, RegistryURL: loaded.Resolver.RegistryURL}
	version, err := cache.Download(ctx, renderer, positional[1])
	if err != nil {
		return err
	}
	fmt.Fprintf(env.output, "%s %s is in %s\n", renderer.Identifier, version, directory)
	fmt.Fprintf(env.output, "To use it, set in the configuration file:\n\n[renderers.%s]\nsource = \"cached\"\nversion = \"%s\"\n",
		renderer.Identifier, version)
	return nil
}
