import { describe, expect, it } from 'vitest';
import { applyHunks, differenceAsOneHunk, type Hunk } from '../src/core/lines';
import type { ClientMessage, Edit, Welcome } from '../src/core/protocol';
import {
  Synchronizer,
  type SynchronizationStatus,
  type SynchronizedDocument,
} from '../src/core/synchronizer';
import { defaultConfiguration } from './support';

/** A document that cannot carry typing over an answer; the editor binding has its own tests. */
class PlainDocument implements SynchronizedDocument {
  content = '';
  private sentContent = '';

  text(): string {
    return this.content;
  }
  replace(text: string): void {
    this.content = text;
  }
  applyToCurrent(hunks: readonly Hunk[]): void {
    this.content = applyHunks(this.content, hunks);
  }
  markSent(): void {
    this.sentContent = this.content;
  }
  applyToSent(hunks: readonly Hunk[]): void {
    if (this.content !== this.sentContent) {
      throw new Error('this test double cannot carry over later typing');
    }
    this.content = applyHunks(this.sentContent, hunks);
  }
}

function setup(text: string) {
  const document = new PlainDocument();
  const sent: ClientMessage[] = [];
  const statuses: SynchronizationStatus[] = [];
  let scheduled: (() => void) | null = null;
  const synchronizer = new Synchronizer({
    document,
    send: (message) => sent.push(message),
    schedule: (task) => {
      scheduled = task;
      return () => {
        scheduled = null;
      };
    },
    statusChanged: (status) => statuses.push(status),
  });
  const welcome = (revision: number, welcomeText: string): Welcome => ({
    type: 'welcome',
    protocolVersion: 1,
    document: { path: '/x.md', name: 'x.md', kind: 'markdown', revision, text: welcomeText },
    state: { type: 'state', modified: false, editorAttached: false, diskConflict: false },
    configuration: defaultConfiguration(),
  });
  synchronizer.handle(welcome(0, text));
  return {
    document,
    sent,
    statuses,
    synchronizer,
    welcome,
    type(newText: string) {
      document.content = newText;
      synchronizer.localChange();
    },
    runTimer() {
      const task = scheduled;
      scheduled = null;
      task?.();
    },
    lastEdit(): Edit {
      const message = sent.at(-1);
      if (message?.type !== 'edit') {
        throw new Error('no edit was sent');
      }
      return message;
    },
  };
}

describe('Synchronizer', () => {
  it('shows the welcome text', () => {
    const { document, synchronizer } = setup('a\nb\n');
    expect(document.content).toBe('a\nb\n');
    expect(synchronizer.status).toBe('synchronized');
  });

  it('sends typing as one edit after the pause and settles on the answer', () => {
    const harness = setup('a\nb\nc');
    harness.type('a\nB\nc');
    expect(harness.sent).toHaveLength(0);
    expect(harness.synchronizer.status).toBe('pending');
    harness.runTimer();
    expect(harness.lastEdit()).toMatchObject({
      baseRevision: 0,
      hunks: [{ startLine: 1, endLine: 2, lines: ['B'] }],
    });
    harness.synchronizer.handle({
      type: 'editAccepted',
      editIdentifier: harness.lastEdit().editIdentifier,
      revision: 1,
      hunks: [],
    });
    expect(harness.synchronizer.status).toBe('synchronized');
    expect(harness.synchronizer.revision).toBe(1);
    expect(harness.statuses).toEqual(['pending', 'synchronized']);
  });

  it('applies a change from elsewhere at once when nothing is pending', () => {
    const harness = setup('a\nb');
    harness.synchronizer.handle({
      type: 'changed',
      baseRevision: 0,
      revision: 1,
      hunks: [{ startLine: 2, endLine: 2, lines: ['c'] }],
      origin: 'editor',
    });
    expect(harness.document.content).toBe('a\nb\nc');
    expect(harness.sent).toHaveLength(0);
  });

  it('holds changes from elsewhere back while an edit is under way', () => {
    const harness = setup('a\nb\nc');
    harness.type('A\nb\nc');
    harness.synchronizer.handle({
      type: 'changed',
      baseRevision: 0,
      revision: 1,
      hunks: [{ startLine: 2, endLine: 3, lines: ['C'] }],
      origin: 'editor',
    });
    // The change made the pending typing go out immediately, based on revision 0.
    expect(harness.lastEdit().baseRevision).toBe(0);
    expect(harness.document.content).toBe('A\nb\nc');
    harness.synchronizer.handle({
      type: 'editAccepted',
      editIdentifier: harness.lastEdit().editIdentifier,
      revision: 2,
      hunks: [{ startLine: 2, endLine: 3, lines: ['C'] }],
    });
    expect(harness.document.content).toBe('A\nb\nC');
    expect(harness.synchronizer.status).toBe('synchronized');
    expect(harness.synchronizer.revision).toBe(2);
  });

  it('sends what was typed while an edit was under way afterwards', () => {
    const harness = setup('a');
    harness.type('ab');
    harness.runTimer();
    const first = harness.lastEdit();
    harness.document.content = 'abc';
    harness.synchronizer.localChange();
    expect(harness.sent).toHaveLength(1);
    harness.synchronizer.handle({
      type: 'editAccepted',
      editIdentifier: first.editIdentifier,
      revision: 1,
      hunks: [],
    });
    harness.runTimer();
    expect(harness.lastEdit()).toMatchObject({
      baseRevision: 1,
      hunks: [{ startLine: 0, endLine: 1, lines: ['abc'] }],
    });
  });

  it('keeps both texts on a conflict until the user decides for theirs', () => {
    const harness = setup('a\nb\nc');
    harness.type('a\nMINE\nc');
    harness.runTimer();
    harness.synchronizer.handle({
      type: 'changed',
      baseRevision: 0,
      revision: 1,
      hunks: [{ startLine: 1, endLine: 2, lines: ['THEIRS'] }],
      origin: 'editor',
    });
    harness.synchronizer.handle({
      type: 'editRejected',
      editIdentifier: harness.lastEdit().editIdentifier,
      revision: 1,
      resolution: [],
    });
    expect(harness.synchronizer.status).toBe('conflict');
    expect(harness.document.content).toBe('a\nMINE\nc');
    harness.type('a\nMINE!\nc');
    harness.runTimer();
    expect(harness.sent).toHaveLength(1);

    harness.synchronizer.resolveConflict('theirs');
    expect(harness.document.content).toBe('a\nTHEIRS\nc');
    expect(harness.synchronizer.status).toBe('synchronized');
  });

  it('sends the merge that keeps the user side when the user decides for mine', () => {
    const harness = setup('a\nb\nc\nd');
    harness.type('a\nMINE\nc\nd');
    harness.runTimer();
    harness.synchronizer.handle({
      type: 'changed',
      baseRevision: 0,
      revision: 1,
      hunks: [
        { startLine: 1, endLine: 2, lines: ['THEIRS'] },
        { startLine: 3, endLine: 4, lines: ['D'] },
      ],
      origin: 'disk',
    });
    harness.synchronizer.handle({
      type: 'editRejected',
      editIdentifier: harness.lastEdit().editIdentifier,
      revision: 1,
      resolution: differenceAsOneHunk('a\nMINE\nc\nd', 'a\nMINE\nc\nD'),
    });
    harness.synchronizer.resolveConflict('mine');
    expect(harness.document.content).toBe('a\nMINE\nc\nD');
    expect(harness.lastEdit()).toMatchObject({
      baseRevision: 1,
      hunks: [{ startLine: 1, endLine: 2, lines: ['MINE'] }],
    });
  });

  it('takes the new text after a reconnect when nothing was pending', () => {
    const harness = setup('a');
    harness.synchronizer.handle(harness.welcome(5, 'b'));
    expect(harness.document.content).toBe('b');
    expect(harness.synchronizer.revision).toBe(5);
  });

  it('sends pending typing again after a reconnect to an unchanged text', () => {
    const harness = setup('a');
    harness.type('ab');
    harness.runTimer();
    harness.synchronizer.handle(harness.welcome(0, 'a'));
    expect(harness.sent).toHaveLength(2);
    expect(harness.lastEdit().baseRevision).toBe(0);
  });

  it('continues after a reconnect that shows the sent edit arrived', () => {
    const harness = setup('a');
    harness.type('ab');
    harness.runTimer();
    harness.synchronizer.handle(harness.welcome(1, 'ab'));
    expect(harness.sent).toHaveLength(1);
    expect(harness.synchronizer.status).toBe('synchronized');
  });

  it('reports a conflict after a reconnect to a text it does not know', () => {
    const harness = setup('a');
    harness.type('ab');
    harness.runTimer();
    harness.synchronizer.handle(harness.welcome(3, 'x'));
    expect(harness.synchronizer.status).toBe('conflict');
    expect(harness.document.content).toBe('ab');
    harness.synchronizer.resolveConflict('mine');
    expect(harness.lastEdit()).toMatchObject({ baseRevision: 3 });
  });
});
