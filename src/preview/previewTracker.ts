import type { Uri } from "vscode";
import type { PreviewHandle } from "../blockmlApi";
import type { CompileJob } from "../compile/compileService";

export interface TrackedPreview {
  uri: Uri;
  rendererId: string;
  /** Compiles that rebuild the inputs of this preview, in order. */
  jobs: CompileJob[];
  handle?: PreviewHandle;
  /** Set by prepare; cleared before a refresh to find previews that no longer exist. */
  seen: boolean;
}

function keyOf(uri: Uri, rendererId: string): string {
  return `${rendererId}|${uri.toString()}`;
}

/**
 * Previews the add-on currently serves. The BlockML API passes no handle to prepare and reports
 * no disposal, so previews are learned in prepare, attached when the webview says hello, and
 * forgotten when the webview says goodbye or when a refresh does not reach prepare any more.
 */
export class PreviewTracker {
  private readonly previews = new Map<string, TrackedPreview>();

  track(uri: Uri, rendererId: string, jobs: CompileJob[]): void {
    const key = keyOf(uri, rendererId);
    const existing = this.previews.get(key);
    if (existing) {
      existing.jobs = jobs;
      existing.seen = true;
    } else {
      this.previews.set(key, { uri, rendererId, jobs, seen: true });
    }
  }

  attach(handle: PreviewHandle): void {
    const tracked = this.previews.get(keyOf(handle.uri, handle.rendererId));
    if (tracked) {
      tracked.handle = handle;
    }
  }

  forget(uri: Uri, rendererId: string): void {
    this.previews.delete(keyOf(uri, rendererId));
  }

  all(): TrackedPreview[] {
    return [...this.previews.values()];
  }

  /** Marks the previews of a URI unseen; returns a check that forgets those prepare did not reach. */
  beginRefresh(uri: Uri): () => void {
    const targets = this.all().filter((tracked) => tracked.uri.toString() === uri.toString());
    targets.forEach((tracked) => (tracked.seen = false));
    return () => {
      for (const tracked of targets) {
        if (!tracked.seen) {
          this.forget(tracked.uri, tracked.rendererId);
        }
      }
    };
  }
}
