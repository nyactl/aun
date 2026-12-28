# Architecture

Aun shows a text file rendered in the browser and writes the edits made there back to the file. It runs on its own (`aun open FILE`) or attached to a Neovim buffer.

The reasons behind the main choices are in the decision records:

- [1. Stack](decisions/0001-stack.md)
- [2. The source text is the document](decisions/0002-source-is-the-document.md)
- [3. Small core, everything else a module](decisions/0003-module-system.md)
- [4. Synchronization](decisions/0004-synchronization-protocol.md)

## Parts

```mermaid
flowchart LR
  subgraph EDITOR["Neovim (optional)"]
    PLUGIN["lua/aun: plugin"]
    BUFFER[("buffer")]
    PLUGIN <--> BUFFER
  end
  subgraph BINARY["aun binary (Go)"]
    CLI["cli: open, check, update"]
    SESSION["session: shared text, merge"]
    SERVER["server: HTTP, WebSocket, token"]
    RENDERERS["renderers: cache, downloads, rendering servers"]
    CHECK["check: headless Chrome"]
    ASSETS[("embedded frontend")]
  end
  subgraph PAGE["Browser page (TypeScript)"]
    CORE["core: editor, live preview, synchronizer, registry"]
    MODULES["modules: renderers and features, loaded on demand"]
    CORE --> MODULES
  end
  FILE[("file on disk")]

  PLUGIN <-->|"JSON lines on standard input and output"| SESSION
  SESSION <-->|"read, atomic write, watch"| FILE
  BUFFER <-->|":write, :checktime"| FILE
  SERVER <-->|"WebSocket, JSON"| CORE
  SERVER --- SESSION
  SERVER --- ASSETS
  SERVER --- RENDERERS
  MODULES -->|"renderer assets, server rendering"| SERVER
  CHECK -->|"DevTools protocol"| PAGE
```

| Path                                   | What it is                                                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `cmd/aun`                              | The binary's entry point.                                                                                     |
| `internal/cli`                         | Commands: `open`, `check`, `update`, `version`.                                                               |
| `internal/session`                     | One document's shared text: revisions, merge, saving, the attached editor. A single goroutine owns all of it. |
| `internal/server`                      | HTTP server: the page, the WebSocket, renderer assets, images of the document. Token and host checks.         |
| `internal/protocol`                    | The messages of both protocols and the protocol version.                                                      |
| `internal/textlines`, `internal/merge` | Lines and hunks, Myers difference, three-way merge.                                                           |
| `internal/document`                    | Reading, atomic writing and watching the file.                                                                |
| `internal/configuration`               | The configuration file and its defaults.                                                                      |
| `internal/catalog`                     | The list of browser renderers, shared with the frontend.                                                      |
| `internal/renderers`                   | The renderer cache, downloads from the package registry, rendering servers.                                   |
| `internal/history`                     | Earlier versions of the file from its git repository, for the diff view.                                      |
| `internal/check`                       | `aun check`: drives headless Chrome over the page's own renderers.                                            |
| `internal/web`                         | The built frontend, embedded.                                                                                 |
| `frontend/src/core`                    | The page's core.                                                                                              |
| `frontend/src/modules`                 | One directory per module: `manifest.ts` and `index.ts`.                                                       |
| `frontend/src/profiles`                | Build profiles: lists of manifests.                                                                           |
| `lua/aun`, `plugin/aun.lua`            | The Neovim plugin.                                                                                            |
| `scripts/check-budget.mjs`             | Checks a build against `frontend/performance-budget.json`.                                                    |
| `e2e`                                  | End-to-end tests with Playwright, including Neovim running headless.                                          |

## The page

```mermaid
flowchart TB
  MAIN["main.ts"] --> APPLICATION["application.ts: wiring"]
  PROFILE["build profile: manifests"] --> APPLICATION
  APPLICATION --> CONNECTION["connection: WebSocket"]
  APPLICATION --> SYNCHRONIZER["synchronizer: one edit under way, buffer the rest"]
  APPLICATION --> EDITOR["editor: CodeMirror 6, text is the file"]
  APPLICATION --> PREVIEW["live preview: decorations from the syntax tree"]
  APPLICATION --> COMMANDS["commands: titles and shortcuts"]
  APPLICATION --> REGISTRY["module registry"]
  APPLICATION --> RENDERING["render service"]
  APPLICATION --> SHELL["shell: status bar with toolbar, sidebar, overlays, banners"]
  APPLICATION --> APPEARANCE["theme and typography"]
  APPEARANCE --> SHELL
  PREVIEW --> RENDERING
  RENDERING --> REGISTRY
  REGISTRY -->|"dynamic import"| MODULE["module implementation"]
  MODULE -->|"module context"| EDITOR
  MODULE --> SHELL
  MODULE --> RENDERING
```

The editor's document is the file's text. The live preview reads the syntax tree and returns decorations; it never changes the text. Where a fenced block has a renderer, the preview puts a widget there that asks the render service for a picture.

What the live preview shows depends on three things besides the text:

```mermaid
stateDiagram-v2
  [*] --> Rendered: page opens, focus in the document
  Rendered --> Revealing: first key, click or chosen place
  Revealing --> Rendered: an extension forbids it (reading mode)
  state Revealing {
    [*] --> BlockClosed
    BlockClosed --> BlockOpen: Enter, click, or an edit at the block; for a table, its Source button
    BlockOpen --> BlockClosed: Escape, or the cursor leaves
  }
```

- Until the reader has done something, the cursor is where the editor put it and reveals nothing. While revealing, the markup of the line with the cursor shows; marks of headings, quotes and tasks are drawn in the margin, so the text keeps its place.
- A table, a diagram or a formula block is one unit for the cursor (an atomic range) while its picture stands for it. Opened, its source shows above the picture.
- A diagram that is wider than its room is scaled down by its `viewBox`, but not below `editor.diagram_minimum_scale_percent` of the size it asks for; from there on its block scrolls sideways.
- The preview offers three things to modules without knowing them. `blockControl` gives the block at the cursor and moves over blocks, for the keys of reading mode and Vim mode. `tableEditing` lets a module supply the widget of a table and take the keyboard into it, instead of showing its source. `modalKeys` says that the keys of a modal editor are in force.
- The Markdown language is put together in `core/markdown/language.ts` from the Lezer parser and the page's own syntax extensions. A language for code blocks is loaded when a block names it, so the first script carries no language but Markdown.
- A widget keeps the height its picture had (or a typical height the first time) while the picture is drawn, so the lines below do not move.

### Modules

```mermaid
stateDiagram-v2
  [*] --> NotInBuild: left out of the build profile
  [*] --> Listed: manifest in the build profile
  Listed --> SwitchedOff: enabled = false, or wrong kind of document
  Listed --> Enabled
  Enabled --> Loading: startup, first command, first block for its renderer, or first table
  Loading --> Active: implementation chunk imported, factory ran
  Loading --> Enabled: import failed, reported, retried on next use
  SwitchedOff --> [*]
  NotInBuild --> [*]
```

A manifest declares the module's commands (with shortcuts), its toolbar buttons, its buttons on blocks and its renderers, so all of them exist for the rest of the page before the module is loaded. A command may say that its shortcut belongs to one place (`within: 'table'`): the page does not bind such a shortcut, the module does on an element it marks with `data-commands-within`, where the keys mean this command even if the page uses them for another, and the palette lists it like any other. A command may also name the keys that run it in reading mode and in the normal mode of the Vim mode (`vimKeys`); the modules that bind keys there bind them. A manifest may name a startup option: when the configuration sets it, a module that normally waits for its command is loaded at startup, which is how the outline, the reading mode and the Vim mode can start switched on. The factory gets a context with the module's options, the editor, the shell, commands, rendering, the session state and the server interface.

### Appearance

Theme and typography belong to the core, because the page has to look right before any module is loaded.

```mermaid
flowchart LR
  FILE[("configuration: theme, fonts, font size, line width")] --> SERVER["server"]
  COOKIES[("cookies: aun-theme, aun-font-size")] --> SERVER
  SERVER -->|"theme mode written into the page"| ROOT["root element: theme mode, custom properties"]
  SERVER -->|"welcome: configuration"| CORE["theme.ts, typography.ts"]
  COOKIES <--> CORE
  CORE --> ROOT
  ROOT --> STYLES["style sheets: light-dark() colours, font size, line width"]
  CORE -->|"dark or not"| PREVIEW["live preview"] --> RENDERING["render service: outcome per theme"]
  CONTROLS["toolbar controls, commands"] --> CORE
```

- A colour is one custom property with both values, `light-dark(light, dark)`. Which one applies follows `color-scheme`: both schemes in auto mode, so the browser follows the system without any script, and one scheme when the root element's `data-theme-mode` says light or dark. Code highlighting and KaTeX use these colours and need nothing else.
- The theme mode comes from the configuration unless one was chosen in the page. The choice is kept in a cookie and not in local storage, because every run listens on another port and local storage belongs to one port. The server reads the cookie and writes the mode into the page it serves, so the first paint already has the right colours.
- Diagrams are pictures with their colours drawn in. A render request says whether the theme is dark; when that changes, the live preview's widgets ask again, and the render service keeps the outcomes of both themes.
- Font, font size and line width reach the style sheets as custom properties. The column of a Markdown document is `line_width_characters` times 0.48 of the font size wide, which is what an average character of running text takes. Diagrams and tables may grow out of the column into the room beside it.
- Markup that the live preview hides must not change the height of its line: a line is as tall with its source shown as without. `e2e/tests/appearance.spec.ts` checks that for every kind of line.
- The toolbar is a place of the shell, like the status bar it sits in: `addToolbarItem` for a place, `toolbarButton` for a button with a label. A module's manifest can declare a button that runs one of its commands; the core draws it, and the first click loads the module.
- The shell can take the status bar out of sight (`hideStatusBar`), which the reading mode uses. The bar comes back at the bottom edge of the window, with the keyboard focus in it, or for a few seconds when asked.
- A banner marks actions that throw something away (`kind: 'danger'`). The banners about a conflict offer "Show the difference" when the build has the command for it (`diff-view.compare-disk`, `diff-view.compare-shared`); the core knows these two identifiers and nothing else of the module.
- A renderer may have themes, listed in the catalog (`internal/catalog/renderers.json`), the first being the default. mermaid's `page` theme reads the page's colours and font from the style sheet at render time, for the theme the request names.

### Rendering

```mermaid
flowchart LR
  FENCE["block: language and source"] --> SERVICE["render service"]
  CONFIGURATION[("configuration: source and version per renderer")] --> SERVICE
  SERVICE -->|"source = server"| PROXY["aun server"] --> REMOTE["Kroki or PlantUML server"]
  SERVICE -->|"browser renderer"| REGISTRY["module registry: load the renderer module"]
  REGISTRY --> LOADER["library loader"]
  LOADER -->|"bundled"| BUNDLED["chunk in the binary"]
  LOADER -->|"cached"| CACHE["downloaded version, served by aun"]
  LOADER -->|"cdn"| CDN["content delivery network"]
  CACHE -.->|"fails"| BUNDLED
  CDN -.->|"fails"| BUNDLED
  BUNDLED --> DRIVER["renderer driver"]
  CACHE --> DRIVER
  CDN --> DRIVER
  DRIVER --> SANITIZE["sanitise markup"] --> WIDGET["widget in the preview, or a line of the check report"]
```

Outcomes are cached by renderer, source text and theme. A failure is an outcome too: the widget shows the renderer's own message and the line it points at.

`aun check` starts the same server without a document, opens `check.html` in headless Chrome, and calls the same render service for every block of every file. The page and the check cannot disagree, because there is only one implementation. Hard-wrapped text is found in the same page, in the same syntax tree the preview is built from (`core/markdown/hard-wraps.ts`); the page returns the joined lines as hunks, and `internal/check` reports them or, with `--fix`, applies them to the file.

## The session

All state of a document belongs to one goroutine in `internal/session`; every request from a page, the editor or the file watcher is a task posted to it.

```mermaid
flowchart TB
  subgraph SESSION["session"]
    TEXT["shared text: lines, revision, history of revisions"]
    QUEUE["page edits waiting for the editor"]
  end
  PAGE_EDIT["page: edit (base revision, hunks)"] --> MERGE{"base is current?"}
  MERGE -->|"yes"| APPLY["apply"]
  MERGE -->|"no"| THREE["three-way merge against the base"]
  THREE -->|"clean"| APPLY
  THREE -->|"conflict"| REJECT["editRejected with a resolution"]
  APPLY -->|"no editor"| TEXT
  APPLY -->|"editor attached"| QUEUE --> PATCH["applyPatch to the editor"] --> BUFFER_CHANGE["bufferChanged from the editor"] --> TEXT
  EDITOR_CHANGE["editor: bufferChanged"] --> TEXT
  DISK["file watcher"] --> DISK_MERGE{"unsaved edits?"}
  DISK_MERGE -->|"no"| TEXT
  DISK_MERGE -->|"yes"| THREE_DISK["three-way merge against the last saved text"] --> TEXT
  TEXT --> BROADCAST["changed to every page"]
```

The sequence of a page edit with an editor attached is drawn in [decision 4](decisions/0004-synchronization-protocol.md).

### Viewer, navigation and tables

```mermaid
flowchart LR
  PREVIEW["live preview"] -->|"block actions"| VIEWER["diagram-viewer: overlay, zoom, export"]
  PREVIEW -->|"blockControl"| KEYS["reading-mode, vim-mode: j k Enter f"]
  PREVIEW -->|"tableEditing"| TABLES["table-editing: cells, toolbar, menu"]
  KEYS -->|"commands"| VIEWER
  KEYS -->|"navigation.ts: headings, blocks, half pages"| EDITOR["editor"]
  TABLES -->|"one change per edit"| EDITOR
  VIEWER -->|"render service"| RENDERING["picture at any size"]
```

- The viewer (`modules/diagram-viewer`) collects the blocks of the document from the syntax tree, asks the render service for the picture of one and shows it in an overlay of the shell. A diagram is an SVG that is sized, not scaled, so it stays sharp; a formula or a table is HTML and is scaled. It is loaded with its first command.
- The jumps between headings and blocks are functions in `core/markdown/navigation.ts`. The `navigation` module offers them as commands, reading mode binds plain keys to them while the document is read-only there, and the Vim mode maps them in its normal mode. In both, the keys that meet a block are handled before the editor moves by lines of the source.
- Table editing (`modules/table-editing`) is loaded with the first table the document shows. Its widget draws the table from a model of rows and cells (`table.ts`). A cell that is typed in holds a text field; every input parses the table's source, changes the model and writes the table back with padded columns, as one change of the document that replaces only what differs. Undo, saving and an attached Neovim therefore need to know nothing about tables. The widget updates its cells in place, so the field keeps the keyboard while the document changes under it.

## Build profiles and the performance budget

A build profile is a file in `frontend/src/profiles` that lists manifests. `make build` uses `full`, `make build-light` uses `light`, which leaves out PlantUML, Graphviz, the version comparison, the diff view and the Vim mode. Code of a module that is not listed is not in the binary. The light profile is built into `internal/web/dist-light` and embedded with the Go build tag `light`, the full one into `internal/web/dist` without a tag, so both binaries can be built side by side, as a release does.

The budget is written down in `frontend/performance-budget.json`:

| What                                                      | Budget                  | Checked by                              |
| --------------------------------------------------------- | ----------------------- | --------------------------------------- |
| Scripts and styles the page loads before it shows a file  | 160 kB gzipped          | `scripts/check-budget.mjs`, every build |
| The whole embedded frontend                               | 15 MB full, 10 MB light | `scripts/check-budget.mjs`, every build |
| Time until a plain Markdown file of 200 sections is shown | 1000 ms                 | `e2e/tests/budget.spec.ts`              |
| Module code requested before the document is shown        | none                    | `e2e/tests/budget.spec.ts`              |

## Security

- The server binds to `127.0.0.1` unless told otherwise.
- Each run has a random token. It arrives once in the address, moves into an `HttpOnly`, `SameSite=Strict` cookie, and the browser is redirected to the address without it. The WebSocket and every endpoint except the static frontend files need the cookie.
- Requests with a host name other than `localhost` or an IP address are refused, which stops DNS rebinding.
- The page's content security policy allows scripts from the server itself only, plus the configured content delivery network if a renderer uses it. Remote images are blocked unless `editor.remote_images` is on.
- Renderer output is sanitised before it enters the page.
- Aun makes no request to another machine unless a renderer's source is `cdn` or `server`, or the user runs `aun update`.

## Quality gates

`make check` runs, in this order: `gofmt` and Prettier checks, TypeScript in strict mode for both workspaces, the light and the full build with their size budgets, `go vet`, `staticcheck`, ESLint with type information, Go unit tests with the race detector, frontend unit tests (including property tests for byte-exact round trips and tests for synchronization and merge), and the Playwright end-to-end tests against both built binaries (one Playwright project per build profile; tests of modules the light build leaves out are skipped there), Chrome and Neovim running headless. `aun check` drives its browser through an interface, so its Go tests use a stand-in and need no Chrome.
