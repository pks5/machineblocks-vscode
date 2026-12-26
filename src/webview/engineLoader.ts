import {
  ENGINE_REGISTRY_GLOBAL,
  type GeometryEngineRegistry,
  type GeometryEngineView,
  type GeometryEngineViewFactory,
} from "@machineblocks/geometry-engine";
import type { PreparedEngine } from "../shared/protocol";

function appendScript(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Could not load the geometry engine script ${url}.`));
    document.head.append(script);
  });
}

/**
 * Loads engine webview scripts once per URL and creates engine views. Defines the registry the
 * scripts register with before any script runs.
 */
export class EngineLoader {
  private readonly registered = new Map<string, GeometryEngineViewFactory>();
  private readonly factories = new Map<string, Promise<GeometryEngineViewFactory>>();

  constructor(
    target: Record<string, unknown> = globalThis as unknown as Record<string, unknown>,
    private readonly loadScript: (url: string) => Promise<void> = appendScript,
  ) {
    const registry: GeometryEngineRegistry = { register: (id, factory) => this.registered.set(id, factory) };
    target[ENGINE_REGISTRY_GLOBAL] = registry;
  }

  /** A new view of the engine; the caller disposes it. */
  async createView(engine: PreparedEngine): Promise<GeometryEngineView> {
    let factory = this.factories.get(engine.script);
    if (!factory) {
      factory = this.loadScript(engine.script).then(() => {
        const registered = this.registered.get(engine.id);
        if (!registered) {
          throw new Error(`${engine.displayName} ${engine.version} did not register the geometry engine ${engine.id}.`);
        }
        return registered;
      });
      this.factories.set(engine.script, factory);
      factory.catch(() => this.factories.delete(engine.script));
    }
    return (await factory)({ baseUrl: engine.baseUrl });
  }
}
