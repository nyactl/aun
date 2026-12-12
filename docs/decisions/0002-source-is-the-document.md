# 2. The source text is the document

Date: 2026-12-17. Status: accepted.

## Context

Lantern shows a Markdown file rendered and lets the user make small edits. The file is shared with Neovim, git and other tools, so an edit must change exactly what the user changed. Rich text editors keep a document model of their own and write Markdown back through a serializer; that rewrites list markers, table padding, line wrapping and escapes in parts of the file nobody touched.

## Decision

The editor's document is the file's text, character for character. Rendering is decoration on top of it:

- CodeMirror 6 holds the text. Lines are separated by `\n` only (`EditorState.lineSeparator`), so carriage returns, a byte order mark and a missing final line break stay in the text as they are.
- The live preview is a set of CodeMirror decorations computed from the syntax tree: markup is hidden, headings and emphasis are styled, and fenced diagrams, mathematics, tables and images are replaced by widgets. Where the cursor is, the source is shown.
- No decoration ever writes to the document. There is no serializer.
- The server keeps the text as lines split on `\n` and joins them the same way. Files that are not valid UTF-8 are refused instead of being converted.

## Consequences

- Round trips are byte-exact by construction; property tests check splitting, joining, differences and patches for arbitrary text.
- What the preview can show is bounded by what decorations can do. Constructs without a widget (HTML blocks, for instance) stay visible as highlighted source.
- Editing happens in the source of the element under the cursor, not in a what-you-see form. This is the same trade Obsidian's live preview makes.

## Alternatives

- **Rich text model with a Markdown serializer** (ProseMirror, Tiptap, Milkdown, Lexical): comfortable editing, but none of them leaves untouched Markdown alone.
- **Split view, source left and HTML right**: byte-exact, but edits happen away from the rendered text, which is what lantern is meant to avoid.
- **Block-wise editing of rendered HTML with a conversion back per block**: keeps other blocks untouched but still normalises the edited one, and needs a converter for every construct.
