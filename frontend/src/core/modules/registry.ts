import type { Command } from '../commands';
import type { Configuration } from '../configuration';
import type { DocumentKind } from '../protocol';
import type { RendererProvider } from '../rendering/render-service';
import type { RendererImplementation } from '../rendering/renderer';
import type {
  BlockActionDeclaration,
  ModuleContext,
  ModuleInstance,
  ModuleManifest,
  ToolbarDeclaration,
} from './module';

/**
 * Decides which modules of the build are switched on, and loads each one
 * the first time it is needed. A module that is switched off is never
 * imported.
 */
export class ModuleRegistry implements RendererProvider {
  private readonly enabled = new Map<string, ModuleManifest>();
  private readonly active = new Map<string, Promise<ModuleInstance>>();
  private readonly rendererModules = new Map<string, ModuleManifest>();

  constructor(
    manifests: readonly ModuleManifest[],
    private readonly configuration: Configuration,
    documentKind: DocumentKind,
    private readonly contextFor: (manifest: ModuleManifest) => ModuleContext,
  ) {
    for (const manifest of manifests) {
      if (this.enabled.has(manifest.identifier)) {
        throw new Error(`module ${manifest.identifier} is listed twice in the build profile`);
      }
      const configured = configuration.modules[manifest.identifier];
      const switchedOn = configured?.enabled ?? manifest.enabledByDefault;
      if (!switchedOn || !manifest.documentKinds.includes(documentKind)) {
        continue;
      }
      this.enabled.set(manifest.identifier, manifest);
      for (const renderer of manifest.renderers) {
        this.rendererModules.set(renderer, manifest);
      }
    }
  }

  /** The manifests of the modules that are switched on, in profile order. */
  enabledModules(): ModuleManifest[] {
    return [...this.enabled.values()];
  }

  /** Loads and starts a module once; later calls return the same instance. */
  activate(identifier: string): Promise<ModuleInstance> {
    const manifest = this.enabled.get(identifier);
    if (manifest === undefined) {
      return Promise.reject(
        new Error(`module ${identifier} is not part of this build or switched off`),
      );
    }
    let instance = this.active.get(identifier);
    if (instance === undefined) {
      instance = manifest.load().then((loaded) => loaded.default(this.contextFor(manifest)));
      this.active.set(identifier, instance);
      instance.catch(() => this.active.delete(identifier));
    }
    return instance;
  }

  /** Starts every module that activates at startup; returns the failures. */
  activateStartupModules(): Promise<{ manifest: ModuleManifest; error: unknown }[]> {
    return this.activateAll(
      this.enabledModules().filter(
        (manifest) => manifest.activation === 'startup' || this.startsSwitchedOn(manifest),
      ),
    );
  }

  /** Starts every module that waits for a table in the document; returns the failures. */
  activateTableModules(): Promise<{ manifest: ModuleManifest; error: unknown }[]> {
    return this.activateAll(
      this.enabledModules().filter((manifest) => manifest.activation === 'table'),
    );
  }

  private async activateAll(
    startup: readonly ModuleManifest[],
  ): Promise<{ manifest: ModuleManifest; error: unknown }[]> {
    const results = await Promise.allSettled(
      startup.map((manifest) => this.activate(manifest.identifier)),
    );
    return results.flatMap((result, index) => {
      const manifest = startup[index];
      return result.status === 'rejected' && manifest !== undefined
        ? [{ manifest, error: result.reason as unknown }]
        : [];
    });
  }

  private startsSwitchedOn(manifest: ModuleManifest): boolean {
    return (
      manifest.startupOption !== undefined &&
      this.configuration.modules[manifest.identifier]?.options[manifest.startupOption] === true
    );
  }

  /** The commands of all enabled modules; running one loads its module. */
  commands(): Command[] {
    return this.enabledModules().flatMap((manifest) =>
      manifest.commands.map((declaration) => ({
        ...declaration,
        run: async () => {
          const instance = await this.activate(manifest.identifier);
          const handler = instance.commands?.[declaration.identifier];
          if (handler === undefined) {
            throw new Error(
              `module ${manifest.identifier} has no handler for ${declaration.identifier}`,
            );
          }
          await handler();
        },
      })),
    );
  }

  /** The toolbar buttons the enabled modules declare. */
  toolbar(): ToolbarDeclaration[] {
    return this.enabledModules().flatMap((manifest) => manifest.toolbar);
  }

  /** The buttons the enabled modules declare for the blocks of the document. */
  blockActions(): BlockActionDeclaration[] {
    return this.enabledModules().flatMap((manifest) => manifest.blockActions);
  }

  provides(rendererIdentifier: string): boolean {
    return this.rendererModules.has(rendererIdentifier);
  }

  async implementation(rendererIdentifier: string): Promise<RendererImplementation> {
    const manifest = this.rendererModules.get(rendererIdentifier);
    if (manifest === undefined) {
      throw new Error(`no enabled module provides the ${rendererIdentifier} renderer`);
    }
    const instance = await this.activate(manifest.identifier);
    const implementation = instance.renderers?.[rendererIdentifier];
    if (implementation === undefined) {
      throw new Error(`module ${manifest.identifier} does not implement ${rendererIdentifier}`);
    }
    return implementation;
  }
}
