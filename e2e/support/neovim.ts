import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect } from '@playwright/test';
import { lanternBinary, repositoryRoot } from './lantern';

const run = promisify(execFile);

/** A Neovim without user configuration, running headless with the plugin loaded. */
export class Neovim {
  private constructor(
    private readonly process: ChildProcess,
    private readonly socket: string,
    readonly path: string,
  ) {}

  /** Starts Neovim on a new file with the given content. */
  static async start(name: string, content: string, configuration = ''): Promise<Neovim> {
    const directory = await mkdtemp(join(tmpdir(), 'lantern-neovim-'));
    const path = join(directory, name);
    const configurationPath = join(directory, 'configuration.toml');
    const socket = join(directory, 'neovim.socket');
    await writeFile(path, content);
    await writeFile(configurationPath, configuration);
    const setup = `lua require('lantern').setup({ binary = '${lanternBinary}', open_browser = false, configuration = '${configurationPath}' })`;
    const process = spawn(
      'nvim',
      [
        '--headless',
        '--clean',
        '--listen',
        socket,
        '--cmd',
        `set runtimepath^=${repositoryRoot}`,
        '-c',
        setup,
        path,
      ],
      { stdio: 'ignore' },
    );
    const neovim = new Neovim(process, socket, path);
    await expect.poll(() => neovim.evaluate('1').catch(() => '')).toBe('1');
    return neovim;
  }

  /** Evaluates a Vim script expression and returns its result as text. */
  async evaluate(expression: string): Promise<string> {
    const { stdout } = await run('nvim', ['--server', this.socket, '--remote-expr', expression]);
    return stdout.trim();
  }

  /** Evaluates a Lua expression. */
  lua(expression: string): Promise<string> {
    return this.evaluate(
      `luaeval("${expression.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}")`,
    );
  }

  /** Types keys as a user would. */
  async type(keys: string): Promise<void> {
    await run('nvim', ['--server', this.socket, '--remote-send', keys]);
  }

  async command(command: string): Promise<void> {
    await this.type(`<Cmd>${command}<CR>`);
  }

  /** The lines of the current buffer joined with line feeds. */
  buffer(): Promise<string> {
    return this.evaluate('join(getline(1, "$"), "\\n")');
  }

  /** Opens the current buffer in lantern and returns the page's address. */
  async openLantern(): Promise<string> {
    await this.command('LanternOpen');
    let address = '';
    await expect
      .poll(async () => {
        address = await this.lua("require('lantern').address() or ''");
        return address;
      })
      .toContain('http://');
    return address;
  }

  stop(): void {
    this.process.kill();
  }
}
