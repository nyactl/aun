import { describe, expect, it, vi } from 'vitest';
import type { Configuration } from '../src/core/configuration';
import { defineManifest, type ModuleContext, type ModuleFactory } from '../src/core/modules/module';
import { ModuleRegistry } from '../src/core/modules/registry';
import { defaultConfiguration } from './support';

function setup(modules: Configuration['modules'] = {}, kind: 'markdown' | 'text' = 'markdown') {
  const started: string[] = [];
  const factory =
    (identifier: string): ModuleFactory =>
    () => {
      started.push(identifier);
      return {
        commands: {
          [`${identifier}.run`]: () => {
            started.push(`${identifier} ran`);
          },
        },
      };
    };
  const loads = {
    status: vi.fn(() => Promise.resolve({ default: factory('status') })),
    palette: vi.fn(() => Promise.resolve({ default: factory('palette') })),
    outline: vi.fn(() => Promise.resolve({ default: factory('outline') })),
    broken: vi.fn(() => Promise.reject(new Error('chunk missing'))),
  };
  const manifests = [
    defineManifest({
      identifier: 'status',
      title: 'Status',
      description: '',
      activation: 'startup',
      load: loads.status,
    }),
    defineManifest({
      identifier: 'palette',
      title: 'Palette',
      description: '',
      activation: 'command',
      commands: [{ identifier: 'palette.run', title: 'Run', shortcut: 'Alt-p' }],
      toolbar: [{ command: 'palette.run', label: 'Commands', order: 1 }],
      blockActions: [{ command: 'palette.run', label: 'Run here' }],
      load: loads.palette,
    }),
    defineManifest({
      identifier: 'outline',
      title: 'Outline',
      description: '',
      activation: 'command',
      startupOption: 'visible',
      documentKinds: ['markdown'],
      commands: [{ identifier: 'outline.run', title: 'Run', shortcut: 'Alt-o' }],
      toolbar: [{ command: 'outline.run', label: 'Outline', order: 2 }],
      load: loads.outline,
    }),
    defineManifest({
      identifier: 'broken',
      title: 'Broken',
      description: '',
      activation: 'startup',
      enabledByDefault: false,
      load: loads.broken,
    }),
  ];
  const registry = new ModuleRegistry(
    manifests,
    { ...defaultConfiguration(), modules },
    kind,
    () => ({}) as ModuleContext,
  );
  return { registry, loads, started };
}

describe('ModuleRegistry', () => {
  it('loads startup modules at startup and command modules on their first command', async () => {
    const { registry, loads, started } = setup();
    expect(await registry.activateStartupModules()).toEqual([]);
    expect(started).toEqual(['status']);
    expect(loads.palette).not.toHaveBeenCalled();

    const command = registry.commands().find(({ identifier }) => identifier === 'palette.run');
    await command?.run();
    await command?.run();
    expect(started).toEqual(['status', 'palette', 'palette ran', 'palette ran']);
    expect(loads.palette).toHaveBeenCalledTimes(1);
  });

  it('never loads a module that is switched off, nor offers its commands', async () => {
    const { registry, loads } = setup({
      status: { enabled: false, options: {} },
      palette: { enabled: false, options: {} },
    });
    await registry.activateStartupModules();
    expect(loads.status).not.toHaveBeenCalled();
    expect(registry.commands().map(({ identifier }) => identifier)).toEqual(['outline.run']);
    await expect(registry.activate('palette')).rejects.toThrow('switched off');
  });

  it('offers the toolbar buttons of the enabled modules without loading them', () => {
    const everything = setup();
    expect(everything.registry.toolbar().map(({ label }) => label)).toEqual([
      'Commands',
      'Outline',
    ]);
    expect(everything.loads.palette).not.toHaveBeenCalled();
    expect(
      setup({ palette: { enabled: false, options: {} } })
        .registry.toolbar()
        .map(({ label }) => label),
    ).toEqual(['Outline']);
    expect(
      setup({}, 'text')
        .registry.toolbar()
        .map(({ label }) => label),
    ).toEqual(['Commands']);
  });

  it('offers the block buttons of the enabled modules without loading them', () => {
    const everything = setup();
    expect(everything.registry.blockActions()).toEqual([
      { command: 'palette.run', label: 'Run here' },
    ]);
    expect(everything.loads.palette).not.toHaveBeenCalled();
    expect(setup({ palette: { enabled: false, options: {} } }).registry.blockActions()).toEqual([]);
  });

  it('leaves out modules that do not fit the kind of document', () => {
    const { registry } = setup({}, 'text');
    expect(registry.enabledModules().map(({ identifier }) => identifier)).toEqual([
      'status',
      'palette',
    ]);
  });

  it('starts a command module at once when its startup option is set', async () => {
    const { registry, started } = setup({ outline: { enabled: true, options: { visible: true } } });
    await registry.activateStartupModules();
    expect(started.sort()).toEqual(['outline', 'status']);
  });

  it('reports a module that fails to start and lets the others run', async () => {
    const { registry, started } = setup({ broken: { enabled: true, options: {} } });
    const failures = await registry.activateStartupModules();
    expect(failures.map(({ manifest }) => manifest.identifier)).toEqual(['broken']);
    expect(started).toEqual(['status']);
  });

  it('refuses a profile that lists a module twice', () => {
    const manifest = defineManifest({
      identifier: 'twice',
      title: '',
      description: '',
      activation: 'startup',
      load: () => Promise.reject(new Error('unused')),
    });
    expect(
      () =>
        new ModuleRegistry(
          [manifest, manifest],
          defaultConfiguration(),
          'text',
          () => ({}) as ModuleContext,
        ),
    ).toThrow('listed twice');
  });
});
