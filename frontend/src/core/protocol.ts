/**
 * The messages the page exchanges with the server over the WebSocket. The
 * server's side of this contract is internal/protocol/protocol.go.
 */
import type { Configuration } from './configuration';
import type { Hunk } from './lines';

export const protocolVersion = 1;

export type DocumentKind = 'markdown' | 'text';

export interface DocumentDescription {
  readonly path: string;
  readonly name: string;
  readonly kind: DocumentKind;
  readonly revision: number;
  readonly text: string;
}

export interface SessionState {
  readonly type: 'state';
  readonly modified: boolean;
  readonly editorAttached: boolean;
  readonly diskConflict: boolean;
}

export interface Welcome {
  readonly type: 'welcome';
  readonly protocolVersion: number;
  readonly document: DocumentDescription;
  readonly state: SessionState;
  readonly configuration: Configuration;
}

export interface Changed {
  readonly type: 'changed';
  readonly baseRevision: number;
  readonly revision: number;
  readonly hunks: readonly Hunk[];
  readonly origin: 'browser' | 'editor' | 'disk';
}

/** `hunks` turn the text the page sent into the text at `revision`. */
export interface EditAccepted {
  readonly type: 'editAccepted';
  readonly editIdentifier: number;
  readonly revision: number;
  readonly hunks: readonly Hunk[];
}

/**
 * `resolution` turns the text the page sent into the merge that keeps the
 * page's side of every conflict.
 */
export interface EditRejected {
  readonly type: 'editRejected';
  readonly editIdentifier: number;
  readonly revision: number;
  readonly resolution: readonly Hunk[];
}

export interface EditorCursor {
  readonly type: 'editorCursor';
  readonly line: number;
  readonly column: number;
}

export interface EditorViewport {
  readonly type: 'editorViewport';
  readonly topLine: number;
}

export interface ServerNotification {
  readonly type: 'notification';
  readonly level: 'information' | 'warning' | 'error';
  readonly message: string;
}

export type ServerMessage =
  | Welcome
  | Changed
  | EditAccepted
  | EditRejected
  | SessionState
  | EditorCursor
  | EditorViewport
  | ServerNotification;

export interface Edit {
  readonly type: 'edit';
  readonly editIdentifier: number;
  readonly baseRevision: number;
  readonly hunks: readonly Hunk[];
}

export type ClientMessage =
  | Edit
  | { readonly type: 'save'; readonly force: boolean }
  | { readonly type: 'reload' }
  | { readonly type: 'undo' }
  | { readonly type: 'redo' }
  | { readonly type: 'cursor'; readonly line: number; readonly column: number };
