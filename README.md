# aun

aun opens a Markdown or other text file in the browser, shows it rendered, and lets you edit it there. The text in the browser is the file's source, so an edit changes exactly the characters you changed and nothing else. It runs on its own or attached to a Neovim buffer, where both sides edit the same text live.

- Live preview in the style of GitHub: the markup of the line under the cursor is shown, everything else is rendered.
- Made for reading: a line of about 72 characters, a font size and a font of your choice, and a theme that follows the system or stays light or dark. Diagrams, mathematics and code are drawn in the colours of the theme.
- Diagrams and mathematics offline: mermaid, PlantUML, Graphviz and KaTeX are in the binary. Other diagram languages go through a Kroki or PlantUML server.
- Renderer versions are yours to choose: bundled, a downloaded version, a content delivery network or a server, per renderer.
- Neovim: live buffer contents without saving, cursor and scroll in step both ways, edits from the page land in the buffer as line patches with a three-way merge, and undo goes through Neovim's history.
- `aun check` renders every diagram of files or folders in headless Chrome and reports failures as `file:line`, for git hooks and continuous integration.
- Every feature beyond the core is a module that can be switched off, is loaded on first use, and can be left out of the build.

How it is built is described in [docs/architecture.md](docs/architecture.md); the reasons are in [docs/decisions](docs/decisions).

## Install

Requirements: Go 1.27, Node.js 26 with npm, and `make`. `aun check` needs Chrome or Chromium. The Neovim plugin needs Neovim 0.10 or newer.

```sh
git clone https://github.com/nyactl/aun
cd aun
make install   # npm ci
make build     # builds the frontend and bin/aun
cp bin/aun ~/.local/bin/
```

`make build-light` builds `bin/aun-light` without PlantUML, Graphviz, the version comparison, the diff view and the Vim mode. It is about 4.5 MB smaller.

## Use

```sh
aun open notes.md                 # opens the browser
aun open --no-browser notes.md    # prints the address instead
aun open --port 8400 notes.md     # fixed port, for a port forward
aun check docs/ README.md         # exit status 1 if a diagram fails
aun update mermaid 13.0.0         # download a renderer version for offline use
aun update mermaid latest
aun version
```

`aun open` keeps running until it is interrupted. Edits are saved after a second without typing (see `editor.automatic_save`), or with the save shortcut. A change of the file by another program appears in the page at once; if it overlaps with unsaved edits in the page, a banner asks which side to keep. The banner's "Show the difference" shows both sides first, where the build has the diff view. When the connection to `aun open` is lost, the page says so and takes no changes until it is back.

### The page

A Markdown file is shown rendered. The markup of a line shows while the cursor is in it, once a key was pressed or the document was clicked; the marks of headings, quotes and tasks hang in the margin, so the text of a line never moves. A click on the file name in the status bar copies its path.

- Tables, diagrams and formulas: the cursor moves over each as one unit. `Enter` or a click shows the source, `Escape` or leaving it shows the picture again.
- Code blocks: the fences are hidden while the cursor is outside the block, the language stands beside the Copy button, and a block with long lines grows into the room beside the text before its lines wrap.
- Footnotes: references show as numbers in the order of their first appearance; the label shows where the cursor is.
- Reading mode (`Alt-r`): a serif font, lines of 60 characters, no markup wherever the cursor is, and no status bar. The text can still be edited. `Alt-r` again, `Escape` or the pointer at the bottom edge of the window bring the status bar back, with a "Leave reading mode" button in it.
- The buttons at the right end of the status bar open the command palette and the outline, change the font size and the theme, and show whitespace.

Files that are not Markdown open as plain text with syntax highlighting.

`aun check` prints one line per failing block and a summary:

```text
docs/design.md:42: mermaid: Parse error on line 3:
aun check: 1 of 17 blocks in 5 files failed
```

### Keys

Every action is a command with a shortcut. `Mod` is Command on macOS and Control elsewhere. `Plus` and `Minus` are the keys beside the digits (on a keyboard with the United States layout, plus is on the `=` key) or on the number pad.

| Shortcut      | Command                                                 | Module             |
| ------------- | ------------------------------------------------------- | ------------------ |
| `Mod-Shift-p` | Show all commands                                       | command-palette    |
| `Mod-s`       | Save                                                    | core               |
| `Alt-b`       | Go to the message above the document                    | core               |
| `Mod-z`       | Undo                                                    | core               |
| `Mod-Shift-z` | Redo                                                    | core               |
| `Alt-t`       | Switch the theme: auto, light, dark                     | core               |
| `Alt-Plus`    | Increase the font size                                  | core               |
| `Alt-Minus`   | Decrease the font size                                  | core               |
| `Alt-0`       | Reset the font size                                     | core               |
| `Mod-Enter`   | Toggle the task on the current line                     | task-toggle        |
| `Alt-o`       | Toggle the outline                                      | outline            |
| `Alt-z`       | Fold or unfold the section at the cursor                | outline            |
| `Alt-Shift-z` | Fold all sections                                       | outline            |
| `Alt-Shift-u` | Unfold all sections                                     | outline            |
| `Alt-a`       | Fold or unfold the alert at the cursor                  | alert-folding      |
| `Alt-Shift-a` | Fold all alerts                                         | alert-folding      |
| `Alt-d`       | Compare with a git revision                             | diff-view          |
| `Alt-Shift-d` | Compare with the file on disk                           | diff-view          |
| `Alt-Shift-o` | Compare with the other side of a conflict               | diff-view          |
| `Alt-v`       | Compare renderer versions for the diagram at the cursor | version-comparison |
| `Alt-w`       | Toggle whitespace display                               | whitespace         |
| `Alt-c`       | Go to the next suspicious character                     | character-checks   |
| `Alt-Shift-c` | Copy the code block at the cursor                       | code-blocks        |
| `Alt-r`       | Toggle reading mode                                     | reading-mode       |
| `Alt-f`       | Toggle focus mode                                       | reading-mode       |
| `Alt-m`       | Toggle Vim key bindings                                 | vim-mode           |

## Neovim

The plugin is in this repository (`plugin/` and `lua/aun/`). With lazy.nvim:

```lua
{
  "nyactl/aun",
  -- or, from a local clone: dir = "~/git/aun",
  build = "make install build",
  cmd = { "AunOpen", "AunStop", "AunToggle" },
  keys = {
    { "<leader>mo", "<cmd>AunOpen<cr>", desc = "Open the buffer in aun" },
    { "<leader>ms", "<cmd>AunStop<cr>", desc = "Stop aun for the buffer" },
    { "<leader>mt", "<cmd>AunToggle<cr>", desc = "Toggle aun for the buffer" },
  },
  opts = {
    -- binary = vim.fn.stdpath("data") .. "/lazy/aun/bin/aun",
  },
  config = function(_, opts)
    require("aun").setup(opts)
  end,
}
```

| Option          | Default                  | Meaning                                                           |
| --------------- | ------------------------ | ----------------------------------------------------------------- |
| `binary`        | `"aun"`                  | Name or path of the binary.                                       |
| `open_browser`  | `true`, `false` over SSH | Whether aun opens the browser itself.                             |
| `configuration` | `nil`                    | A configuration file instead of the default one.                  |
| `arguments`     | `{}`                     | Further arguments for `aun open`, such as `{ "--port", "8400" }`. |

`:AunOpen` starts aun for the current buffer; a second call shows the address again. `:AunStop` ends it, and so does leaving Neovim. `:checkhealth aun` checks the binary.

While a buffer is open in aun:

- the page shows the buffer, saved or not, and follows every change as it is typed;
- the page marks the line of Neovim's cursor and scrolls with Neovim; a click in the page moves Neovim's cursor;
- an edit in the page is applied to the buffer as a patch of the changed lines. If the buffer changed in the meantime the edit is merged three ways against the last text both sides had; if both changed the same lines, nothing is overwritten and the page asks;
- undo and redo in the page are Neovim's undo and redo, and saving in the page is `:write`.

### Over SSH

Run Neovim on the remote machine and the browser on your own. Forward a fixed port and open the address that `:AunOpen` prints:

```sh
ssh -L 8400:127.0.0.1:8400 host
```

```lua
opts = { arguments = { "--port", "8400" } }
```

The address carries a token that is valid for that run only.

## Configuration

One file, `~/.config/aun/configuration.toml` (or `$XDG_CONFIG_HOME/aun/configuration.toml`, or the path in `AUN_CONFIGURATION`, or `--configuration FILE`). Without a file aun works offline with everything switched on. All keys with their defaults:

```toml
[server]
bind_address = "127.0.0.1"
port = 0                     # 0: any free port
open_browser = true

[editor]
automatic_save = true
automatic_save_delay_milliseconds = 1000
theme = "auto"               # "auto" (follows the system), "light" or "dark"
font_family = ""             # a CSS font list for prose; empty: the system's interface font
code_font_family = ""        # a CSS font list for code; empty: the system's monospace font
font_size_pixels = 17        # 12 to 28
line_width_characters = 72   # about this many characters in a line of prose, 40 to 200
diagram_minimum_scale_percent = 60  # a diagram that is too wide shrinks to this share of its size, 10 to 100
follow_editor_cursor = true  # scroll the page to Neovim's cursor
follow_editor_scroll = true  # scroll the page with Neovim's window
remote_images = false        # load images from other machines

[resolver]
cdn_url = "https://cdn.jsdelivr.net/npm"
registry_url = "https://registry.npmjs.org"
cache_directory = ""         # default: the user cache directory, aun/renderers
```

### Appearance

The toolbar at the end of the status bar has the controls for how the document looks: `A−` and `A+` change the font size, and the theme switch goes from auto (a half-filled circle, follows the system) to light (a sun) to dark (a moon) and back. Its tooltip names the theme in use.

`editor.theme` and `editor.font_size_pixels` are where the page starts. A theme or font size chosen in the page is remembered in the browser and wins from then on, also in later runs. "Reset the font size" goes back to the configured size.

The fonts are the ones of the system, so nothing is loaded and the page looks at home on every machine. `font_family` and `code_font_family` take any font that is installed:

```toml
[editor]
font_family = "Charter, 'Bitstream Charter', Georgia, serif"
code_font_family = "'JetBrains Mono', monospace"
font_size_pixels = 18
line_width_characters = 80
```

The line width counts characters of running text. Diagrams and tables may be wider than that; code files that are not Markdown use the whole window.

A diagram that is wider than the room it has (up to 1000 pixels) is scaled down to fit. It is not scaled below `diagram_minimum_scale_percent` of its own size, where its text would get too small to read; from there on it scrolls sideways inside its block. With 100 a diagram is never scaled down.

### Renderers

A renderer is bound to the languages of fenced code blocks. The browser renderers are `mermaid`, `plantuml`, `graphviz` (languages `dot` and `graphviz`) and `math` (KaTeX, for `$...$` and `$$...$$`).

```toml
[renderers.mermaid]
source = "bundled"           # "bundled", "cached", "cdn" or "server"
version = ""                 # for "cached" and "cdn": a version or "latest"
languages = ["mermaid"]
theme = "page"               # mermaid only: "page" or "default"
```

| Source    | Where the renderer comes from                                                                       |
| --------- | --------------------------------------------------------------------------------------------------- |
| `bundled` | The copy in the binary. The default, and the only one that needs nothing else.                      |
| `cached`  | A version downloaded once with `aun update RENDERER VERSION`, then used offline.                    |
| `cdn`     | Loaded from `resolver.cdn_url` each time. The only source that lets the page talk to another host.  |
| `server`  | A rendering server draws the block; needs `url`, and `server_protocol` (`"kroki"` or `"plantuml"`). |

If a `cached` or `cdn` version cannot be loaded, the block is drawn with the bundled copy and says so.

With `theme = "page"` mermaid draws in the colours and the font of the page, in the light and in the dark theme. `theme = "default"` gives mermaid's own look.

A newer mermaid without a new aun:

```sh
aun update mermaid 13.0.0
```

```toml
[renderers.mermaid]
source = "cached"
version = "13.0.0"
```

More languages through Kroki; the name of the table is the diagram type as Kroki names it:

```toml
[renderers.d2]
source = "server"
url = "https://kroki.example.org"
languages = ["d2"]

[renderers.plantuml]
source = "server"
url = "https://plantuml.example.org"
server_protocol = "plantuml"
languages = ["plantuml", "puml"]
```

### Modules

Every module has `enabled`. A module that is switched off is never loaded and its commands do not exist.

```toml
[modules.vim-mode]
enabled = false
```

| Module                                    | What it does                                                                                                 | Options (default)                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| `mermaid`, `plantuml`, `graphviz`, `math` | The browser renderers.                                                                                       |                                                                       |
| `version-comparison`                      | Draws a diagram with a second renderer version, side by side.                                                | `source` (`"cached"`; or `"cdn"`), `version` (`"latest"`)             |
| `whitespace`                              | Shows spaces, tabs, trailing whitespace and line endings.                                                    | `visible` (`false`)                                                   |
| `character-checks`                        | Flags invisible characters, curly quotes in code, mixed line endings, a byte order mark; shows the encoding. |                                                                       |
| `file-language`                           | Syntax highlighting for files that are not Markdown.                                                         |                                                                       |
| `code-blocks`                             | Syntax highlighting and a copy button for fenced code blocks.                                                |                                                                       |
| `task-toggle`                             | Ticks task list checkboxes with a click or a key.                                                            |                                                                       |
| `alert-folding`                           | Folds alerts (`> [!NOTE]`) down to their title.                                                              | `folded` (`false`)                                                    |
| `hover-preview`                           | Shows link targets, footnote texts and abbreviations on hover.                                               |                                                                       |
| `paste-markdown`                          | Pastes rich text and HTML as Markdown.                                                                       |                                                                       |
| `outline`                                 | Headings in a sidebar, over the document in a narrow window; folds sections.                                 | `visible` (`false`)                                                   |
| `diff-view`                               | Compares with a git revision, the file on disk or the other side of a conflict; follows the document.        | `layout` (`"side-by-side"`; or `"unified"`)                           |
| `reading-mode`                            | The page as a reader sees it, without markup and status bar; focus mode dims all but the current block.      | `active` (`false`), `focus` (`false`), `line_width_characters` (`60`) |
| `vim-mode`                                | Vim key bindings in the page; the mode stands in the status bar.                                             | `active` (`false`)                                                    |
| `command-palette`                         | Lists and runs every command.                                                                                |                                                                       |
| `word-count`                              | Word count and reading time in the status bar.                                                               | `words_per_minute` (`200`)                                            |

Abbreviations for the hover preview are defined as `*[HTML]: Hypertext Markup Language` on a line of their own.

## Security

aun listens on `127.0.0.1` and every run has its own random token, without which the server answers nothing but the static page files. The page loads scripts only from aun itself, unless a renderer is set to `cdn`. Images from other machines are blocked unless `editor.remote_images` is on. No request leaves the machine unless a renderer's source is `cdn` or `server`, or you run `aun update` or ask the version comparison for a version that is not downloaded yet. Downloads are checked against the checksum the registry publishes. The theme and the font size chosen in the page are kept in two cookies, `aun-theme` and `aun-font-size`, which hold nothing but those two values.

## Development

```sh
make check    # formatting, types, both builds with their size budget, lint, unit tests, end-to-end tests of both builds
make format
make build
```

The end-to-end tests need Chrome and Neovim. They run once per build profile, as the Playwright projects `full` and `light`; a test of a module that the light build leaves out says so with `needsModules` and is skipped there. The size and time budget of the page is in [frontend/performance-budget.json](frontend/performance-budget.json) and is checked by every build and by the end-to-end tests.

A new feature is a directory in `frontend/src/modules` with a `manifest.ts` and an `index.ts`, plus a line in the build profiles in `frontend/src/profiles`. A new browser renderer also gets an entry in `internal/catalog/renderers.json`.

## License

MIT, see [LICENSE](LICENSE).
