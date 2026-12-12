// Package configuration loads lantern's one configuration file. Every key is
// optional: without a file lantern runs offline with the bundled renderers.
package configuration

import (
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/BurntSushi/toml"

	"github.com/nyactl/lantern/internal/catalog"
)

const (
	SourceBundled = "bundled"
	SourceCached  = "cached"
	SourceCDN     = "cdn"
	SourceServer  = "server"

	ServerProtocolKroki    = "kroki"
	ServerProtocolPlantUML = "plantuml"

	VersionLatest = "latest"
)

type Configuration struct {
	Server    Server              `toml:"server" json:"-"`
	Editor    Editor              `toml:"editor" json:"editor"`
	Resolver  Resolver            `toml:"resolver" json:"resolver"`
	Modules   map[string]Module   `toml:"-" json:"modules"`
	Renderers map[string]Renderer `toml:"renderers" json:"renderers"`
}

type Server struct {
	BindAddress string `toml:"bind_address"`
	Port        int    `toml:"port"`
	OpenBrowser bool   `toml:"open_browser"`
}

type Editor struct {
	AutomaticSave                  bool   `toml:"automatic_save" json:"automaticSave"`
	AutomaticSaveDelayMilliseconds int    `toml:"automatic_save_delay_milliseconds" json:"automaticSaveDelayMilliseconds"`
	Theme                          string `toml:"theme" json:"theme"`
	FollowEditorCursor             bool   `toml:"follow_editor_cursor" json:"followEditorCursor"`
	FollowEditorScroll             bool   `toml:"follow_editor_scroll" json:"followEditorScroll"`
	RemoteImages                   bool   `toml:"remote_images" json:"remoteImages"`
}

type Resolver struct {
	CDNURL         string `toml:"cdn_url" json:"cdnUrl"`
	RegistryURL    string `toml:"registry_url" json:"-"`
	CacheDirectory string `toml:"cache_directory" json:"-"`
}

// Module carries the switch every module has and the options only the
// module itself understands.
type Module struct {
	Enabled bool           `json:"enabled"`
	Options map[string]any `json:"options"`
}

type Renderer struct {
	Source         string   `toml:"source" json:"source"`
	Version        string   `toml:"version" json:"version"`
	URL            string   `toml:"url" json:"-"`
	ServerProtocol string   `toml:"server_protocol" json:"-"`
	Languages      []string `toml:"languages" json:"languages"`
}

// Default returns the configuration lantern uses without a file.
func Default() Configuration {
	configuration := Configuration{
		Server: Server{BindAddress: "127.0.0.1", Port: 0, OpenBrowser: true},
		Editor: Editor{
			AutomaticSave:                  true,
			AutomaticSaveDelayMilliseconds: 1000,
			Theme:                          "system",
			FollowEditorCursor:             true,
			FollowEditorScroll:             true,
		},
		Resolver: Resolver{
			CDNURL:      "https://cdn.jsdelivr.net/npm",
			RegistryURL: "https://registry.npmjs.org",
		},
		Modules:   map[string]Module{},
		Renderers: map[string]Renderer{},
	}
	for _, renderer := range catalog.Renderers() {
		configuration.Renderers[renderer.Identifier] = Renderer{
			Source:    SourceBundled,
			Languages: renderer.Languages,
		}
	}
	return configuration
}

// DefaultPath returns where the configuration file is looked up.
func DefaultPath() string {
	if path := os.Getenv("LANTERN_CONFIGURATION"); path != "" {
		return path
	}
	base := os.Getenv("XDG_CONFIG_HOME")
	if base == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return ""
		}
		base = filepath.Join(home, ".config")
	}
	return filepath.Join(base, "lantern", "configuration.toml")
}

// Load reads the file at path on top of the defaults. A missing file is not
// an error.
func Load(path string) (Configuration, error) {
	configuration := Default()
	if path == "" {
		return configuration, nil
	}
	content, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return configuration, nil
	}
	if err != nil {
		return configuration, err
	}
	if err := configuration.merge(string(content)); err != nil {
		return configuration, fmt.Errorf("%s: %w", path, err)
	}
	return configuration, nil
}

type file struct {
	Configuration
	Modules map[string]map[string]any `toml:"modules"`
}

func (configuration *Configuration) merge(content string) error {
	parsed := file{Configuration: *configuration}
	bundled := parsed.Renderers
	parsed.Renderers = map[string]Renderer{}
	metadata, err := toml.Decode(content, &parsed)
	if err != nil {
		return err
	}
	if undecoded := metadata.Undecoded(); len(undecoded) > 0 {
		return fmt.Errorf("unknown key %q", undecoded[0].String())
	}

	modules := map[string]Module{}
	for identifier, table := range parsed.Modules {
		module := Module{Enabled: true, Options: map[string]any{}}
		for key, value := range table {
			if key != "enabled" {
				module.Options[camelCase(key)] = value
				continue
			}
			enabled, isBoolean := value.(bool)
			if !isBoolean {
				return fmt.Errorf("modules.%s.enabled must be true or false", identifier)
			}
			module.Enabled = enabled
		}
		modules[identifier] = module
	}

	renderers := bundled
	for identifier, renderer := range parsed.Renderers {
		if renderer.Source == "" {
			renderer.Source = SourceBundled
		}
		if len(renderer.Languages) == 0 {
			renderer.Languages = bundled[identifier].Languages
		}
		if len(renderer.Languages) == 0 {
			renderer.Languages = []string{identifier}
		}
		if renderer.Source == SourceServer && renderer.ServerProtocol == "" {
			renderer.ServerProtocol = ServerProtocolKroki
		}
		renderers[identifier] = renderer
	}

	*configuration = parsed.Configuration
	configuration.Modules = modules
	configuration.Renderers = renderers
	return configuration.validate()
}

func (configuration *Configuration) validate() error {
	if net.ParseIP(configuration.Server.BindAddress) == nil {
		return fmt.Errorf("server.bind_address %q is not an IP address", configuration.Server.BindAddress)
	}
	if configuration.Server.Port < 0 || configuration.Server.Port > 65535 {
		return fmt.Errorf("server.port %d is out of range", configuration.Server.Port)
	}
	if !slices.Contains([]string{"system", "light", "dark"}, configuration.Editor.Theme) {
		return fmt.Errorf("editor.theme must be system, light or dark, not %q", configuration.Editor.Theme)
	}
	if configuration.Editor.AutomaticSaveDelayMilliseconds < 0 {
		return errors.New("editor.automatic_save_delay_milliseconds must not be negative")
	}
	for _, address := range []struct{ key, value string }{
		{"resolver.cdn_url", configuration.Resolver.CDNURL},
		{"resolver.registry_url", configuration.Resolver.RegistryURL},
	} {
		if err := validateURL(address.value); err != nil {
			return fmt.Errorf("%s: %w", address.key, err)
		}
	}
	for identifier, renderer := range configuration.Renderers {
		if err := validateRenderer(identifier, renderer); err != nil {
			return fmt.Errorf("renderers.%s: %w", identifier, err)
		}
	}
	return nil
}

func validateRenderer(identifier string, renderer Renderer) error {
	_, runsInBrowser := catalog.Find(identifier)
	switch renderer.Source {
	case SourceBundled, SourceCached, SourceCDN:
		if !runsInBrowser {
			return fmt.Errorf("source %q needs a browser renderer; this one only works with source \"server\"", renderer.Source)
		}
	case SourceServer:
		if err := validateURL(renderer.URL); err != nil {
			return fmt.Errorf("url: %w", err)
		}
		if !slices.Contains([]string{ServerProtocolKroki, ServerProtocolPlantUML}, renderer.ServerProtocol) {
			return fmt.Errorf("server_protocol must be kroki or plantuml, not %q", renderer.ServerProtocol)
		}
	default:
		return fmt.Errorf("source must be bundled, cached, cdn or server, not %q", renderer.Source)
	}
	return nil
}

func validateURL(value string) error {
	parsed, err := url.Parse(value)
	if err != nil {
		return err
	}
	if (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return fmt.Errorf("%q is not an http or https address", value)
	}
	return nil
}

func camelCase(key string) string {
	parts := strings.Split(key, "_")
	for index := 1; index < len(parts); index++ {
		if parts[index] != "" {
			parts[index] = strings.ToUpper(parts[index][:1]) + parts[index][1:]
		}
	}
	return strings.Join(parts, "")
}

// CacheDirectory returns where downloaded renderer versions are kept.
func (configuration Configuration) CacheDirectory() (string, error) {
	if configuration.Resolver.CacheDirectory != "" {
		return configuration.Resolver.CacheDirectory, nil
	}
	base, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(base, "lantern", "renderers"), nil
}
