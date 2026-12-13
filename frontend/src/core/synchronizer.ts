/**
 * Keeps the page's text in step with the server's shared text.
 *
 * The page never merges. It sends its local changes as one edit at a time,
 * based on the last revision it knows; the server merges an edit with
 * whatever happened in between and answers with the outcome. While an edit
 * is under way, changes from others wait in a buffer, because the answer to
 * the edit already contains them.
 */
import { applyHunks, differenceAsOneHunk, type Hunk } from './lines';
import type { Changed, ClientMessage, DocumentDescription, ServerMessage } from './protocol';

/** The text the user edits, as the synchronizer needs to see it. */
export interface SynchronizedDocument {
  text(): string;
  replace(text: string): void;
  /** Applies hunks that refer to the current text. */
  applyToCurrent(hunks: readonly Hunk[]): void;
  /** Remembers the current text as the one an edit was sent from. */
  markSent(): void;
  /**
   * Applies hunks that refer to the text at the last `markSent`, keeping
   * what the user typed since.
   */
  applyToSent(hunks: readonly Hunk[]): void;
}

export type SynchronizationStatus = 'synchronized' | 'pending' | 'conflict';

export interface SynchronizerHost {
  readonly document: SynchronizedDocument;
  send(message: ClientMessage): void;
  /** Runs `task` after `milliseconds`; the result cancels it. */
  schedule(task: () => void, milliseconds: number): () => void;
  statusChanged(status: SynchronizationStatus): void;
}

/** How long typing may pause before the changes are sent. */
export const flushDelayMilliseconds = 100;

interface SentEdit {
  readonly editIdentifier: number;
  readonly text: string;
}

export class Synchronizer {
  private confirmedText = '';
  private confirmedRevision = -1;
  private sent: SentEdit | null = null;
  private buffered: Changed[] = [];
  private resolution: readonly Hunk[] | null = null;
  private inConflict = false;
  private dirty = false;
  private cancelFlush: (() => void) | null = null;
  private nextEditIdentifier = 1;
  private lastStatus: SynchronizationStatus = 'synchronized';

  constructor(private readonly host: SynchronizerHost) {}

  get status(): SynchronizationStatus {
    if (this.inConflict) {
      return 'conflict';
    }
    return this.sent !== null || this.dirty ? 'pending' : 'synchronized';
  }

  /** The text as the server last had it. */
  get sharedText(): string {
    return this.confirmedText;
  }

  get revision(): number {
    return this.confirmedRevision;
  }

  /** The user changed the text. */
  localChange(): void {
    this.dirty = true;
    if (this.sent === null && !this.inConflict) {
      this.cancelFlush?.();
      this.cancelFlush = this.host.schedule(() => {
        this.flush();
      }, flushDelayMilliseconds);
    }
    this.reportStatus();
  }

  /** Sends pending local changes now, unless an edit is already under way. */
  flush(): void {
    this.cancelFlush?.();
    this.cancelFlush = null;
    if (this.sent !== null || this.inConflict || this.confirmedRevision < 0) {
      return;
    }
    const text = this.host.document.text();
    this.dirty = false;
    const hunks = differenceAsOneHunk(this.confirmedText, text);
    if (hunks.length > 0) {
      this.sent = { editIdentifier: this.nextEditIdentifier++, text };
      this.host.document.markSent();
      this.host.send({
        type: 'edit',
        editIdentifier: this.sent.editIdentifier,
        baseRevision: this.confirmedRevision,
        hunks,
      });
    }
    this.reportStatus();
  }

  handle(message: ServerMessage): void {
    switch (message.type) {
      case 'welcome':
        this.connected(message.document);
        break;
      case 'changed':
        this.changed(message);
        break;
      case 'editAccepted':
        if (message.editIdentifier === this.sent?.editIdentifier) {
          this.accepted(this.sent, message.revision, message.hunks);
        }
        break;
      case 'editRejected':
        if (message.editIdentifier === this.sent?.editIdentifier) {
          this.rejected(message.resolution);
        }
        break;
      default:
        break;
    }
    this.reportStatus();
  }

  /**
   * Ends a conflict. "mine" keeps the user's side wherever the two overlap
   * and sends it; "theirs" drops the user's unsent changes.
   */
  resolveConflict(side: 'mine' | 'theirs'): void {
    if (!this.inConflict) {
      return;
    }
    this.inConflict = false;
    if (side === 'theirs') {
      this.host.document.replace(this.confirmedText);
      this.dirty = false;
    } else {
      if (this.resolution !== null) {
        this.host.document.applyToSent(this.resolution);
      }
      this.dirty = true;
      this.flush();
    }
    this.resolution = null;
    this.reportStatus();
  }

  private connected(description: DocumentDescription): void {
    const { document } = this.host;
    const firstConnection = this.confirmedRevision < 0;
    const unconfirmed = this.sent !== null || this.dirty || this.inConflict;
    const sentText = this.sent?.text;
    this.sent = null;
    this.buffered = [];
    const previousText = this.confirmedText;
    this.confirmedText = description.text;
    this.confirmedRevision = description.revision;

    if (firstConnection || !unconfirmed) {
      if (document.text() !== description.text) {
        document.replace(description.text);
      }
      this.dirty = false;
      return;
    }
    // The connection dropped with changes the server may or may not have
    // seen. If its text is one this page knows, only the rest is pending.
    if (description.text === previousText || description.text === sentText) {
      this.inConflict = false;
      this.resolution = null;
      this.dirty = true;
      this.flush();
      return;
    }
    this.inConflict = document.text() !== description.text;
    this.resolution = null;
    this.dirty = false;
  }

  private changed(message: Changed): void {
    if (this.inConflict) {
      this.confirm(message);
      return;
    }
    if (this.sent === null && this.dirty) {
      this.flush();
    }
    if (this.sent !== null) {
      this.buffered.push(message);
      return;
    }
    this.host.document.applyToCurrent(message.hunks);
    this.confirm(message);
  }

  private confirm(message: Changed): void {
    this.confirmedText = applyHunks(this.confirmedText, message.hunks);
    this.confirmedRevision = message.revision;
  }

  private accepted(sent: SentEdit, revision: number, hunks: readonly Hunk[]): void {
    this.confirmedText = applyHunks(sent.text, hunks);
    this.confirmedRevision = revision;
    this.sent = null;
    this.buffered = [];
    if (hunks.length > 0) {
      this.host.document.applyToSent(hunks);
    }
    if (this.dirty) {
      this.localChange();
    }
  }

  private rejected(resolution: readonly Hunk[]): void {
    for (const message of this.buffered) {
      this.confirm(message);
    }
    this.buffered = [];
    this.sent = null;
    this.resolution = resolution;
    this.inConflict = true;
  }

  private reportStatus(): void {
    const { status } = this;
    if (status !== this.lastStatus) {
      this.lastStatus = status;
      this.host.statusChanged(status);
    }
  }
}
