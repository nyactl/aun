package configuration

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"
)

func TestDefaultsWorkOffline(t *testing.T) {
	configuration, err := Load(filepath.Join(t.TempDir(), "missing.toml"))
	if err != nil {
		t.Fatal(err)
	}
	if configuration.Server.BindAddress != "127.0.0.1" {
		t.Errorf("bind address = %q", configuration.Server.BindAddress)
	}
	for identifier, renderer := range configuration.Renderers {
		if renderer.Source != SourceBundled {
			t.Errorf("renderer %s defaults to source %q", identifier, renderer.Source)
		}
	}
	editor := configuration.Editor
	if editor.Theme != ThemeAuto || editor.FontSizePixels != 17 || editor.LineWidthCharacters != 72 || editor.FontFamily != "" {
		t.Errorf("editor = %+v", editor)
	}
	if editor.DiagramMinimumScalePercent != 60 {
		t.Errorf("diagram minimum scale = %d", editor.DiagramMinimumScalePercent)
	}
}

func TestMerge(t *testing.T) {
	configuration := Default()
	err := configuration.merge(`
[editor]
theme = "dark"
font_family = "'Iosevka Aile', sans-serif"
font_size_pixels = 19

[modules.vim-mode]
enabled = false

[modules.reading-mode]
line_width = 80

[renderers.mermaid]
source = "cached"
version = "13.0.0"

[renderers.d2]
source = "server"
url = "http://localhost:8000"
`)
	if err != nil {
		t.Fatal(err)
	}
	if configuration.Editor.Theme != "dark" || !configuration.Editor.AutomaticSave {
		t.Errorf("editor = %+v", configuration.Editor)
	}
	if editor := configuration.Editor; editor.FontFamily != "'Iosevka Aile', sans-serif" || editor.FontSizePixels != 19 || editor.LineWidthCharacters != 72 {
		t.Errorf("editor = %+v", editor)
	}
	if configuration.Modules["vim-mode"].Enabled {
		t.Error("vim-mode stays enabled")
	}
	if module := configuration.Modules["reading-mode"]; !module.Enabled || module.Options["lineWidth"] != int64(80) {
		t.Errorf("reading-mode = %+v", module)
	}
	if renderer := configuration.Renderers["mermaid"]; renderer.Source != SourceCached || renderer.Languages[0] != "mermaid" {
		t.Errorf("mermaid = %+v", renderer)
	}
	if renderer := configuration.Renderers["d2"]; renderer.ServerProtocol != ServerProtocolKroki || renderer.Languages[0] != "d2" {
		t.Errorf("d2 = %+v", renderer)
	}
	if renderer := configuration.Renderers["mermaid"]; renderer.Theme != "page" {
		t.Errorf("mermaid keeps the theme %q without a theme key, want page", renderer.Theme)
	}
	if configuration.Renderers["plantuml"].Source != SourceBundled {
		t.Error("renderers without an entry lose their default")
	}

	encoded, err := json.Marshal(configuration)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "localhost:8000") {
		t.Error("the page receives a renderer server address it never needs")
	}
}

func TestMergeRejectsMistakes(t *testing.T) {
	for name, content := range map[string]string{
		"unknown key":             "[editor]\ncolour = 1",
		"unknown source":          "[renderers.mermaid]\nsource = \"web\"",
		"unknown renderer theme":  "[renderers.mermaid]\ntheme = \"forest\"",
		"theme without themes":    "[renderers.graphviz]\ntheme = \"page\"",
		"server without address":  "[renderers.d2]\nsource = \"server\"",
		"bundled without package": "[renderers.d2]\nsource = \"bundled\"",
		"host name as address":    "[server]\nbind_address = \"localhost\"",
		"enabled not boolean":     "[modules.outline]\nenabled = \"no\"",
		"unknown theme":           "[editor]\ntheme = \"system\"",
		"font size too small":     "[editor]\nfont_size_pixels = 4",
		"line width too large":    "[editor]\nline_width_characters = 500",
		"diagram scale too small": "[editor]\ndiagram_minimum_scale_percent = 5",
		"diagram scale too large": "[editor]\ndiagram_minimum_scale_percent = 150",
		"font family with a rule": "[editor]\nfont_family = \"serif; color: red\"",
	} {
		configuration := Default()
		if err := configuration.merge(content); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestRendererTheme(t *testing.T) {
	configuration := Default()
	if theme := configuration.Renderers["mermaid"].Theme; theme != "page" {
		t.Errorf("mermaid draws in the theme %q by default, want page", theme)
	}
	if theme := configuration.Renderers["graphviz"].Theme; theme != "" {
		t.Errorf("graphviz has the theme %q, want none", theme)
	}
	if err := configuration.merge("[renderers.mermaid]\ntheme = \"default\""); err != nil {
		t.Fatal(err)
	}
	if renderer := configuration.Renderers["mermaid"]; renderer.Theme != "default" || renderer.Source != SourceBundled {
		t.Errorf("mermaid = %+v", renderer)
	}
	encoded, err := json.Marshal(configuration.Renderers["mermaid"])
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(encoded), `"theme":"default"`) {
		t.Errorf("the page does not learn the theme: %s", encoded)
	}
}
