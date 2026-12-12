# 1. Stack: Go binary, TypeScript frontend, Lua plugin

Date: 2026-12-17. Status: accepted.

## Context

Lantern has three parts that run in three places: a process on the machine that holds the file, a page in a browser, and a plugin inside Neovim. It has to install without a runtime, start fast, and work offline.

## Decision

- **Server and command line: Go**, one static binary. The built frontend is embedded with `go:embed`, so there is nothing to install next to the binary and nothing to keep in step with it.
- **Frontend: TypeScript in strict mode, built with Vite**, on CodeMirror 6. The build splits every module into its own chunk; see [3. Module system](0003-module-system.md).
- **Neovim plugin: Lua**, in this repository (`lua/`, `plugin/`), so the plugin and the binary it talks to are versioned together.
- **npm workspaces** (`frontend`, `e2e`) with a committed lockfile. No other package manager is needed.
- Go dependencies are kept to three: a WebSocket library, a TOML parser and a file watcher. Headless Chrome is driven with a small DevTools protocol client of our own instead of a browser automation library.

## Consequences

- A release is one file per platform. A light build is the same binary with a smaller embedded frontend.
- Go and TypeScript both describe the wire messages (`internal/protocol`, `frontend/src/core/protocol.ts`). The duplication is deliberate and small; a protocol version number catches a mismatch at run time.
- TypeScript is pinned to 6.0 because the lint toolchain does not support 7.0 yet.

## Alternatives

- **Node server**: one language for server and page, but needs a runtime on every machine, including remote ones reached over SSH.
- **Server inside Neovim (Lua)**: no extra process, but then lantern cannot run without Neovim, and the merge and renderer download logic would live in the editor.
- **Rust**: equally fitting; Go was chosen for consistency with the owner's other tools.
