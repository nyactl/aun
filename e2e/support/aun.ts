import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { test as base, expect, type Page } from '@playwright/test';

export const repositoryRoot = resolve(import.meta.dirname, '../..');

const binaries: Readonly<Record<string, string>> = { full: 'aun', light: 'aun-light' };

/** The binary of the build profile the running test belongs to. */
export function aunBinary(): string {
  const profile = base.info().project.name;
  const binary = binaries[profile];
  if (binary === undefined) {
    throw new Error(`no binary is known for the project "${profile}"`);
  }
  return join(repositoryRoot, 'bin', binary);
}

/** The modules of a build profile, read from the list the build itself uses. */
function profileModules(profile: string): ReadonlySet<string> {
  const source = readFileSync(
    join(repositoryRoot, 'frontend', 'src', 'profiles', `${profile}.ts`),
    'utf8',
  );
  return new Set(
    [...source.matchAll(/'\.\.\/modules\/([a-z-]+)\/manifest'/g)].map((match) => match[1] ?? ''),
  );
}

/** Skips the running test if the build under test leaves one of the modules out. */
export function needsModules(...identifiers: string[]): void {
  const profile = base.info().project.name;
  const modules = profileModules(profile);
  const missing = identifiers.filter((identifier) => !modules.has(identifier));
  base.skip(missing.length > 0, `the ${profile} build has no ${missing.join(', ')}`);
}

/** Whether the build under test has the module. */
export function hasModule(identifier: string): boolean {
  return profileModules(base.info().project.name).has(identifier);
}

export interface OpenedDocument {
  /** The address of the page, session token included. */
  readonly address: string;
  readonly path: string;
  read(): Promise<string>;
  write(text: string): Promise<void>;
  /** Ends the `aun open` process behind the page. */
  stop(): void;
}

export interface Workspace {
  readonly directory: string;
  /** Writes a file into the workspace and returns its path. */
  file(name: string, content: string | Uint8Array): Promise<string>;
  /** Writes a configuration file that later `open` calls use. */
  configure(toml: string): Promise<void>;
  /** Writes the file and starts `aun open` on it. */
  open(name: string, content: string): Promise<OpenedDocument>;
}

async function firstLine(process: ChildProcess): Promise<string> {
  if (process.stdout === null) {
    throw new Error('aun was started without a standard output pipe');
  }
  const lines = createInterface({ input: process.stdout });
  for await (const line of lines) {
    lines.close();
    return line;
  }
  throw new Error('aun exited without printing its address');
}

export const test = base.extend<{ workspace: Workspace }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads a fixture's dependencies from this pattern
  workspace: async ({}, use) => {
    const directory = await mkdtemp(join(tmpdir(), 'aun-test-'));
    const configurationPath = join(directory, 'configuration.toml');
    const processes: ChildProcess[] = [];
    const file = async (name: string, content: string | Uint8Array): Promise<string> => {
      const path = join(directory, name);
      await writeFile(path, content);
      return path;
    };
    await use({
      directory,
      file,
      async configure(toml) {
        await writeFile(configurationPath, toml);
      },
      async open(name, content) {
        const path = await file(name, content);
        const child = spawn(
          aunBinary(),
          ['open', '--no-browser', '--configuration', configurationPath, path],
          { stdio: ['ignore', 'pipe', 'inherit'] },
        );
        processes.push(child);
        return {
          address: await firstLine(child),
          path,
          read: () => readFile(path, 'utf8'),
          write: (text) => writeFile(path, text),
          stop: () => {
            child.kill();
          },
        };
      },
    });
    for (const child of processes) {
      child.kill();
    }
  },
});

/** Opens the page and waits until the document is on screen. */
export async function show(page: Page, document: OpenedDocument): Promise<void> {
  await page.goto(document.address);
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'modules');
}

/** The text of the editor's document, read from the editor itself. */
export async function editorText(page: Page): Promise<string> {
  return page.locator('.cm-content').evaluate((content) => {
    const view = (
      content as unknown as { cmTile?: { view?: unknown }; cmView?: { view?: unknown } }
    ).cmTile?.view as { state: { doc: { toString(): string } } } | undefined;
    if (view === undefined) {
      throw new Error('the editor view is not reachable from its content element');
    }
    return view.state.doc.toString();
  });
}

/** Where the cursor is: the number of its line and what stands in that line. */
export async function cursorLine(page: Page): Promise<string> {
  return page.locator('.cm-content').evaluate((content) => {
    const view = (content as unknown as { cmTile?: { view?: unknown } }).cmTile?.view as
      | {
          state: {
            selection: { main: { head: number } };
            doc: { lineAt(position: number): { number: number; text: string } };
          };
        }
      | undefined;
    if (view === undefined) {
      throw new Error('the editor view is not reachable from its content element');
    }
    const line = view.state.doc.lineAt(view.state.selection.main.head);
    return `${line.number}: ${line.text}`;
  });
}

export { expect };
