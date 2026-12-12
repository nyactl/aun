# 3. Small core, everything else a module

Date: 2026-12-17. Status: accepted.

## Context

Lantern's features have very different weights: showing whitespace costs a few hundred bytes, PlantUML several megabytes. Different users want different subsets, and a file without diagrams should not pay for diagram renderers.

## Decision

The core does five things: open and save a file, keep it in step with the editor and the file system, run the CodeMirror editor with the live preview, load the configuration, and manage modules. Every renderer and every other feature is a **module** behind one interface (`frontend/src/core/modules/module.ts`).

A module has two parts:

- a **manifest**: a small static object with the module's identifier, when to load it, and the commands and renderers it offers. Manifests are part of the page's first script.
- an **implementation**: a separate chunk with a factory function. It receives a context object that is the only way to reach the editor, the page frame, rendering, commands and the server. Modules never import each other.

Modules can be left out at three levels:

1. **Run time.** `[modules.NAME] enabled = false` in the configuration. The registry never imports a module that is switched off.
2. **On demand.** An enabled module is imported when first needed: at startup after the document is on screen, when one of its commands first runs, or when the document first contains a block for one of its renderers.
3. **Build time.** A build profile (`frontend/src/profiles/*.ts`) is a list of manifests. A module that is not listed is not in the bundle at all, because nothing else refers to its implementation.

Commands are declared in manifests with a title and a keyboard shortcut, so the command palette and the key handling know every command before any module code is loaded.

**Renderers** are modules too. A renderer module provides a driver and a way to load the bundled copy of its library. The core's render service decides where the library comes from: bundled, a cached download, a CDN, or a rendering server. A copy that fails to load falls back to the bundled one and says so in the page. The catalog of browser renderers (`internal/catalog/renderers.json`) is read by both the server and the page.

## Consequences

- The first script contains the core and the manifests only. A performance budget on its size and on what a plain Markdown file loads is checked by tests.
- `lantern check` uses the same registry and render service in a headless page, so it renders with exactly the code the page uses.
- A feature that needs something from another feature has to get it through the core's context. That is a constraint on purpose; it keeps modules removable.

## Alternatives

- **One bundle with feature flags**: simpler, but every user downloads and parses everything, and nothing can be left out of a build.
- **Plugins loaded from user directories at run time**: more open, but it needs a stable public interface, sandboxing and a distribution story. The module interface is internal for now and can become that later.
