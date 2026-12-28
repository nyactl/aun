<p align="center">
  <img src="docs/images/logo.svg" alt="" width="120" height="120">
</p>

<h1 align="center">aun</h1>

<p align="center">
  <a href="https://github.com/nyactl/aun/actions/workflows/check.yml"><img src="https://github.com/nyactl/aun/actions/workflows/check.yml/badge.svg" alt="check"></a>
  <a href="https://github.com/nyactl/aun/releases/latest"><img src="https://img.shields.io/github/v/release/nyactl/aun" alt="release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/nyactl/aun" alt="License: MIT"></a>
</p>

A Markdown editor in the browser that shows the file rendered while you write it, on its own or side by side with Neovim. One binary, no account, nothing leaves your machine.

![Neovim on the left, aun on the right: text, a table row and a diagram node typed in Neovim appear rendered as they are typed, and a cell typed in the browser appears in Neovim](docs/images/side-by-side.gif)

|                                                                                         |                                                                        |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| ![A table that is edited in its cells, with its toolbar](docs/images/table-editing.png) | ![A diagram in the full-screen viewer](docs/images/diagram-viewer.png) |
| Tables are edited where they are shown                                                  | Diagrams full screen: zoom, move, export                               |

![Mathematics and a diagram in the dark theme](docs/images/dark-theme.png)

aun opens a Markdown or other text file in the browser, shows it rendered, and lets you edit it there. The text in the browser is the file's source, so an edit changes exactly the characters you changed and nothing else. It runs on its own or attached to a Neovim buffer, where both sides edit the same text live.

- Live preview in the style of GitHub: the markup of the line under the cursor is shown, everything else is rendered.
- Made for reading: a line of about 72 characters, a font size and a font of your choice, and a theme that follows the system or stays light or dark. Diagrams, mathematics and code are drawn in the colours of the theme.
- Diagrams and mathematics offline: mermaid, PlantUML, Graphviz and KaTeX are in the binary. Other diagram languages go through a Kroki or PlantUML server.
- A full-screen viewer for diagrams, formulas and tables: zoom and move with the mouse or the keyboard, go from one to the next, save a diagram as SVG or PNG.
- Tables are edited where they are shown: type in a cell, and a row, a column, an alignment or a sorted column is a key or a menu away. The source is written back with padded columns, and you never line up a pipe.
- The keys of Vim for moving around, in reading mode and in the normal mode of the Vim mode.
- Renderer versions are yours to choose: bundled, a downloaded version, a content delivery network or a server, per renderer.
- Neovim: live buffer contents without saving, cursor and scroll in step both ways, edits from the page land in the buffer as line patches with a three-way merge, and undo goes through Neovim's history.
- `aun check` renders every diagram of files or folders in headless Chrome and reports failures as `file:line`, for git hooks and continuous integration. It warns about hard-wrapped text as well, and `--fix` joins it.
- Every feature beyond the core is a module that can be switched off, is loaded on first use, and can be left out of the build.

How it is built is described in [docs/architecture.md](docs/architecture.md); the reasons are in [docs/decisions](docs/decisions).

## Install

With Homebrew:

```sh
brew install nyactl/tap/aun
```

Every [release](https://github.com/nyactl/aun/releases/latest) also has archives for macOS and Linux on `arm64` and `amd64` (`aun_<version>_<os>_<arch>.tar.gz`), `.deb` and `.rpm` packages, and a signed `checksums.txt` (see [RELEASING.md](RELEASING.md#verifying-release-signatures)):

```sh
tar -xzf aun_*_darwin_arm64.tar.gz aun
mv aun ~/.local/bin/    # or any other directory on your PATH
aun version
```

Windows is not supported yet: there is no build for it, and the Neovim plugin and the tests run only on macOS and Linux.

The `aun-light_…` archives hold `aun-light`, the same without PlantUML, Graphviz, the version comparison, the diff view and the Vim mode. It is about 4.5 MB smaller.

`aun check` needs Chrome or Chromium; it finds an installed one, or takes the path from `--chrome` or `AUN_CHROME`. The Neovim plugin needs Neovim 0.10 or newer.

### From source

Requirements: Go 1.27, Node.js 26 with npm, and `make`.

```sh
git clone https://github.com/nyactl/aun
cd aun
make install   # npm ci
make build     # builds the frontend and bin/aun
cp bin/aun ~/.local/bin/
```

`make build-light` builds `bin/aun-light`.

## Use

![Typing in the rendered page, editing a table in its cells, a diagram full screen, and the dark theme](docs/images/editing.gif)

```sh
aun open notes.md                 # opens the browser
aun open --no-browser notes.md    # prints the address instead
aun open --port 8400 notes.md     # fixed port, for a port forward
aun check docs/ README.md         # exit status 1 if a diagram fails
aun check --fix docs/             # joins hard-wrapped lines as well
aun update mermaid 13.0.0         # download a renderer version for offline use
aun update mermaid latest
aun version
```

`aun open` keeps running until it is interrupted. Edits are saved after a second without typing (see `editor.automatic_save`), or with the save shortcut. A change of the file by another program appears in the page at once; if it overlaps with unsaved edits in the page, a banner asks which side to keep. The banner's "Show the difference" shows both sides first, where the build has the diff view. When the connection to `aun open` is lost, the page says so and takes no changes until it is back.

### The page

A Markdown file is shown rendered. The markup of a line shows while the cursor is in it, once a key was pressed or the document was clicked; the marks of headings, quotes and tasks hang in the margin, so the text of a line never moves. A click on the file name in the status bar copies its path.

- Diagrams and formulas: the cursor moves over each as one unit. `Enter` or a click shows the source, `Escape` or leaving it shows the picture again. A diagram that is too wide is scaled down, and scrolls sideways once its text would get too small.
- Tables: the cursor moves over a table as one unit as well. `Enter` or a click goes into its cells; see [Tables](#tables).
- Every diagram, formula block and table has a "Full screen" button while the pointer is over it or the cursor is at it; see [The full-screen viewer](#the-full-screen-viewer).
- Code blocks: the fences are hidden while the cursor is outside the block, the language stands beside the Copy button, and a block with long lines grows into the room beside the text before its lines wrap.
- Footnotes: references show as numbers in the order of their first appearance; the label shows where the cursor is.
- Reading mode (`Alt-r`): a serif font, lines of 60 characters, no markup wherever the cursor is, and no status bar. The text is not changed there: the keys move through it as in Vim (see [Keys](#keys)), and `Enter` shows the block at the cursor full screen. With `navigation_keys = false` the keys type as usual. `Alt-r` again, `Escape` or the pointer at the bottom edge of the window bring the status bar back, with a "Leave reading mode" button in it.
- The buttons at the right end of the status bar open the command palette and the outline, change the font size and the theme, and show whitespace.

Files that are not Markdown open as plain text with syntax highlighting.

### Tables

A click into a cell, or `Enter` at a table, puts the keyboard into the cell. The cell that is typed in shows its Markdown, the others show what it makes. Every change is written into the source at once, and only the table changes there: its columns are padded again, its pipes at the edges and the colons of its alignment stay as they were, and a pipe typed into a cell is written `\|`. Undo and an attached Neovim see such a change like any other.

- `Tab` and `Shift-Tab` go to the next and the previous cell; `Tab` in the last cell adds a row. `Enter` goes down, and from the last row on to the line after the table. `Shift-Enter` breaks the line inside the cell (written `<br>`). The arrow keys go to the neighbouring cell from the edge of the text. `Escape` goes back to the document.
- With the Vim mode a click or `Enter` stands on a cell without typing: `h` `j` `k` `l` move, `i` and `a` type at the start and the end of the cell, `o` and `O` add a row below and above, `u` undoes, `Escape` stops typing and then leaves the table.
- The buttons above the table and the menu of a cell (right click) insert, move and delete the row or the column of the cursor, align the column, and sort the rows by it: numbers by their value, and the other way round the second time. The keys are in the menu and in the table below.
- Rows copied from a spreadsheet, or lines of comma-separated values, are pasted into the cells from the cursor on; the table grows by the rows and columns they need.
- "Source" above the table shows its source, as `Enter` does for a diagram.
- A table is centred on the text, like a diagram or a formula. It may be wider than the text: then it grows to both sides, up to 24 pixels from the edges of the window; wider than that, it scrolls sideways inside its block from its left edge, and its columns keep their width. "Fit" above the table keeps that table as wide as the text, "Expand" lets it grow again. `full_width = false` makes "Fit" the default.
- "Insert a table" (`Alt-Shift-t`) asks for the number of rows, the header among them, and of columns. The columns are named "Column 1" and so on, and the first name is selected to be typed over.

### The full-screen viewer

"Full screen" on a block, `Alt-Enter`, or `f` in reading mode and in the normal mode of the Vim mode show the diagram, the formula or the table at the cursor over the whole window, fitted to it and drawn in the colours of the theme. A diagram stays sharp at every size.

| Key                               | What it does                                 |
| --------------------------------- | -------------------------------------------- |
| wheel, pinch, `+` `-`             | Zoom, around the pointer or the middle       |
| `0`, `1`                          | Fit to the window, actual size               |
| drag, arrow keys, `h` `j` `k` `l` | Move                                         |
| `n`, `p`                          | The next, the previous block of the document |
| `q`, `Escape`                     | Close; the cursor is at the block shown last |

The toolbar has the same as buttons, and "Copy SVG", "Save SVG" and "Save PNG" for a diagram. The PNG has twice the size of the diagram and the background of the page; the SVG has none. The picture follows the theme and the document while the viewer is open.

`aun check` prints one line per failing block and a summary:

```text
docs/design.md:42: mermaid: Parse error on line 3:
docs/design.md:58: warning: hard-wrapped over 3 lines
aun check: 1 of 17 blocks in 5 files failed, 1 hard-wrapped texts (--fix joins them)
```

A paragraph or list item that is wrapped over several source lines breaks in the middle of a sentence on the page, which shows source lines. Such text is a warning and leaves the exit status alone. `aun check --fix` joins its lines in the Markdown files and changes nothing else: code, tables, headings, metadata at the start of a file, and lines that end in two spaces, a backslash or `<br>` stay as they are.

### Keys

Every action is a command with a shortcut. `Mod` is Command on macOS and Control elsewhere. `Plus` and `Minus` are the keys beside the digits (on a keyboard with the United States layout, plus is on the `=` key) or on the number pad.

| Shortcut      | Command                                                                        | Module             |
| ------------- | ------------------------------------------------------------------------------ | ------------------ |
| `Mod-Shift-p` | Show all commands                                                              | command-palette    |
| `Mod-s`       | Save                                                                           | core               |
| `Alt-b`       | Go to the message above the document                                           | core               |
| `Mod-z`       | Undo                                                                           | core               |
| `Mod-Shift-z` | Redo                                                                           | core               |
| `Alt-t`       | Switch the theme: auto, light, dark                                            | core               |
| `Alt-Plus`    | Increase the font size                                                         | core               |
| `Alt-Minus`   | Decrease the font size                                                         | core               |
| `Alt-0`       | Reset the font size                                                            | core               |
| `Mod-Enter`   | Toggle the task on the current line                                            | task-toggle        |
| `Alt-o`       | Toggle the outline                                                             | outline            |
| `Alt-z`       | Fold or unfold the section at the cursor                                       | outline            |
| `Alt-Shift-z` | Fold all sections                                                              | outline            |
| `Alt-Shift-u` | Unfold all sections                                                            | outline            |
| `Alt-a`       | Fold or unfold the alert at the cursor                                         | alert-folding      |
| `Alt-Shift-a` | Fold all alerts                                                                | alert-folding      |
| `Alt-d`       | Compare with a git revision                                                    | diff-view          |
| `Alt-Shift-d` | Compare with the file on disk                                                  | diff-view          |
| `Alt-Shift-o` | Compare with the other side of a conflict                                      | diff-view          |
| `Alt-v`       | Compare renderer versions for the diagram at the cursor                        | version-comparison |
| `Alt-w`       | Toggle whitespace display                                                      | whitespace         |
| `Alt-c`       | Go to the next suspicious character                                            | character-checks   |
| `Alt-Shift-c` | Copy the code block at the cursor                                              | code-blocks        |
| `Alt-r`       | Toggle reading mode                                                            | reading-mode       |
| `Alt-f`       | Toggle focus mode                                                              | reading-mode       |
| `Alt-m`       | Toggle Vim key bindings                                                        | vim-mode           |
| `Alt-Enter`   | Show the diagram at the cursor full screen                                     | diagram-viewer     |
| `Alt-k`       | Show the keys of reading mode, Vim mode, the viewer and tables                 | navigation         |
| `Alt-Shift-t` | Insert a table                                                                 | table-editing      |
| `Alt-Shift-e` | Show the source of the table at the cursor                                     | table-editing      |
| `Alt-Shift-w` | Let the table at the cursor use the width of the window, or fit it to the text | table-editing      |

These keys apply while the keyboard is in a table; `Alt-Shift-c` means the column there, not the code block. `Comma` and `Period` are the keys that also have `<` and `>` on a keyboard with the United States layout.

| Shortcut                                      | Command                              |
| --------------------------------------------- | ------------------------------------ |
| `Alt-Shift-Enter`, `Alt-Shift-b`              | Insert a row above, below            |
| `Alt-Shift-ArrowUp`, `Alt-Shift-ArrowDown`    | Move the row up, down                |
| `Alt-Shift-Backspace`                         | Delete the row                       |
| `Alt-Shift-Comma`, `Alt-Shift-Period`         | Insert a column to the left, right   |
| `Alt-Shift-ArrowLeft`, `Alt-Shift-ArrowRight` | Move the column to the left, right   |
| `Alt-Shift-x`                                 | Delete the column                    |
| `Alt-Shift-l`, `Alt-Shift-c`, `Alt-Shift-r`   | Align the column left, centre, right |
| `Alt-Shift-s`                                 | Sort the rows by the column          |

In reading mode, and in the normal mode of the Vim mode, these keys move through the document. They are plain keys, so they exist only there and never get in the way of typing. The palette lists them beside the commands, and `Alt-k` shows them all.

| Keys               | What they do                                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `j`, `k`           | One line down, up; a table, a diagram or a formula is one stop                                                             |
| `Ctrl-d`, `Ctrl-u` | Half a page down, up                                                                                                       |
| `gg`, `G`          | To the start, the end of the document                                                                                      |
| `]]`, `[[`         | To the next, the previous heading                                                                                          |
| `]d`, `[d`         | To the next, the previous diagram, formula or table                                                                        |
| `Enter`            | Go into the table at the cursor, or show the source of the diagram or formula; in reading mode, show the block full screen |
| `f`                | Show the block at the cursor full screen                                                                                   |
| `/`                | Find                                                                                                                       |

Without reading mode and Vim mode the document has the usual keys of an editor, and the four jumps are commands in the palette.

## Neovim

The plugin is in this repository (`plugin/` and `lua/aun/`). It starts the `aun` binary, so install that first. With lazy.nvim:

```lua
{
  "nyactl/aun",
  cmd = { "AunOpen", "AunStop", "AunToggle" },
  keys = {
    { "<leader>mo", "<cmd>AunOpen<cr>", desc = "Open the buffer in aun" },
    { "<leader>ms", "<cmd>AunStop<cr>", desc = "Stop aun for the buffer" },
    { "<leader>mt", "<cmd>AunToggle<cr>", desc = "Toggle aun for the buffer" },
  },
  opts = {
    -- binary = "aun",  -- the default: the binary on your PATH; or the path of one
  },
  config = function(_, opts)
    require("aun").setup(opts)
  end,
}
```

To build the binary from the plugin's own clone instead, add `build = "make install build"` and set `binary = vim.fn.stdpath("data") .. "/lazy/aun/bin/aun"`.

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

| Module                                    | What it does                                                                                                                                | Options (default)                                                                                 |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `mermaid`, `plantuml`, `graphviz`, `math` | The browser renderers.                                                                                                                      |                                                                                                   |
| `version-comparison`                      | Draws a diagram with a second renderer version, side by side.                                                                               | `source` (`"cached"`; or `"cdn"`), `version` (`"latest"`)                                         |
| `whitespace`                              | Shows spaces, tabs, trailing whitespace and line endings.                                                                                   | `visible` (`false`)                                                                               |
| `character-checks`                        | Flags invisible characters, curly quotes in code, mixed line endings, a byte order mark; shows the encoding.                                |                                                                                                   |
| `file-language`                           | Syntax highlighting for files that are not Markdown.                                                                                        |                                                                                                   |
| `code-blocks`                             | Syntax highlighting and a copy button for fenced code blocks.                                                                               |                                                                                                   |
| `diagram-viewer`                          | Shows a diagram, a formula or a table over the whole window, to zoom, move, go through the others and export.                               | `zoom_step_percent` (`25`), `pan_step_pixels` (`80`), `maximum_fit_percent` (`200`)               |
| `table-editing`                           | Lets a table be edited where it is shown, and inserts tables.                                                                               | `full_width` (`true`)                                                                             |
| `task-toggle`                             | Ticks task list checkboxes with a click or a key.                                                                                           |                                                                                                   |
| `alert-folding`                           | Folds alerts (`> [!NOTE]`) down to their title.                                                                                             | `folded` (`false`)                                                                                |
| `hover-preview`                           | Shows link targets, footnote texts and abbreviations on hover.                                                                              |                                                                                                   |
| `paste-markdown`                          | Pastes rich text and HTML as Markdown.                                                                                                      |                                                                                                   |
| `outline`                                 | Headings in a sidebar, over the document in a narrow window; folds sections.                                                                | `visible` (`false`)                                                                               |
| `navigation`                              | Jumps between headings and blocks; lists the keys of reading mode, Vim mode, the viewer and tables.                                         |                                                                                                   |
| `diff-view`                               | Compares with a git revision, the file on disk or the other side of a conflict; follows the document.                                       | `layout` (`"side-by-side"`; or `"unified"`)                                                       |
| `reading-mode`                            | The page as a reader sees it, without markup and status bar, moved through with the keys of Vim; focus mode dims all but the current block. | `active` (`false`), `focus` (`false`), `line_width_characters` (`60`), `navigation_keys` (`true`) |
| `vim-mode`                                | Vim key bindings in the page; the mode stands in the status bar. Tables, diagrams and formulas are one stop each.                           | `active` (`false`)                                                                                |
| `command-palette`                         | Lists and runs every command.                                                                                                               |                                                                                                   |
| `word-count`                              | Word count and reading time in the status bar.                                                                                              | `words_per_minute` (`200`)                                                                        |

`maximum_fit_percent` is how far the viewer enlarges a small picture to fit the window. With `navigation_keys = false` reading mode leaves every key to the text, which can be edited there then.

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

## The name

aun (阿吽, _a-un_) joins the first and the last sound of the Sanskrit alphabet as Japanese Buddhism handed them down: _a_, spoken with the mouth open, and _un_, spoken with it closed. Together they stand for beginning and end, and for two that act as one. The guardian pairs at Japanese temple and shrine gates show it, one figure with its mouth open and one with it closed, and _a-un no kokyū_, "the breath of a-un", describes two people who work in step without a word.

aun is built around that idea: Neovim and the page are two views of one text that move together. The logo shows the pair as the Japanese quotation marks 「 and 」, one opening and one closing, around the cursor where writing and reading meet.

## Support

[![GitHub Sponsors](https://img.shields.io/github/sponsors/nyactl?style=flat&logo=github&label=Sponsor)](https://github.com/sponsors/nyactl)

If aun makes your Markdown easier to read and write, consider sponsoring: it helps keep the project maintained.

## License

MIT, see [LICENSE](LICENSE).
