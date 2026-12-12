# 4. Synchronization: one shared text, line-range patches, three-way merge

Date: 2026-12-17. Status: accepted.

## Context

Up to three parties change the same text: the page, an attached Neovim buffer, and whatever writes the file on disk. Edits from the page must reach the buffer or the file without overwriting what happened elsewhere in the meantime, and undo has to make sense.

## Decision

**The server holds the shared text** as lines with a revision number. Every change is a list of hunks; a hunk replaces a range of lines of a known base text. The same hunk shape is used between page and server, between server and editor, and in the merge.

**The page never merges.** It sends its changes as one edit at a time, based on the last revision it has seen. While an edit is under way, changes from others wait in a buffer. The server answers each edit:

- `editAccepted` with the hunks that turn the text the page sent into the new shared text (empty unless something else happened in between), or
- `editRejected` when the edit conflicts, with the hunks of the merge that keeps the page's side. The page shows both choices; nothing is overwritten until the user picks one.

**The server merges three-way.** An edit based on an older revision is merged with the current text against that older revision (`internal/merge`, a line-based diff3 on Myers differences). Changes to different lines combine; changes to the same lines that differ are a conflict. The same merge handles a file that changes on disk while there are unsaved edits.

**With an editor attached, its buffer is the shared text.**

- The plugin reports every buffer change as a hunk with the buffer's change tick. The server mirrors the buffer.
- A page edit is not applied by the server. It is sent to the plugin as `applyPatch` with the tick it was computed against. The plugin applies it with `nvim_buf_set_lines` only if the tick still matches, so the change lands in Neovim's undo history like any other edit. If the user typed in between, the plugin rejects the patch, and the server merges again against the newer buffer.
- Undo and redo requested in the page are forwarded to Neovim, whose history is the only one that knows every change. Saving is Neovim's `:write`.
- The plugin talks to its `lantern open --editor` process over standard input and output with one JSON message per line. The process ends when Neovim closes the pipe.

**Without an editor**, the server writes the file itself, atomically, and watches its directory. An outside change to a clean document is loaded; one that meets unsaved edits is merged, and a conflict there is shown as a banner with "overwrite" and "load from disk".

Both protocols carry a version number in their first message. A mismatch stops with a message that says which side to update.

```mermaid
sequenceDiagram
  participant P as Page
  participant S as Server
  participant N as Neovim plugin
  P->>S: edit (base revision 7, hunks)
  Note over S: merge with revision 9 against revision 7
  S->>N: applyPatch (expected tick 41, hunks)
  alt buffer unchanged
    N->>S: bufferChanged (tick 42, patch identifier)
    N->>S: patchApplied
    S->>P: editAccepted (revision 10, hunks from others)
  else user typed meanwhile
    N->>S: bufferChanged (tick 42)
    N->>S: patchRejected
    Note over S: merge again, send a new applyPatch
  end
```

## Consequences

- Concurrent edits to different lines always combine. Concurrent edits to the same line are never resolved silently.
- The page's logic is a small state machine (`frontend/src/core/synchronizer.ts`) that can be tested without a browser. The merge exists once, in Go.
- A conflict costs a round trip before the user sees it. On a local connection that is not noticeable.
- Line-based merging reports a conflict when both sides change different words of one line. That is the conservative choice.

## Alternatives

- **Operational transformation or CRDTs**: merge character by character without conflicts, but they merge overlapping edits silently, which is what the requirement forbids, and they need Neovim to speak the same algorithm.
- **Last writer wins with a change tick check and a retry in the page** (as markbridge.nvim does for single blocks): simple, but a rejected edit has to be found again in the new text by content, which fails for repeated lines.
- **Lantern connects to Neovim's RPC socket** instead of the plugin starting a child process: no pipe protocol of our own, but lantern would need a msgpack client and the plugin could not own the process lifetime.
