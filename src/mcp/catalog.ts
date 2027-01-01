import { realpathSync, statSync, watch } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import {
  discoverWorkflows,
  inRoot,
  workflowDirectory,
  workflowImports,
  type WorkflowList,
} from "./discovery.ts";

type Listener = (changes: {
  tools: boolean;
  resources: boolean;
}) => Promise<void> | void;
const debounceMs = 50;

export interface WorkflowCatalog extends WorkflowList, AsyncDisposable {
  subscribe(listener: Listener): () => void;
}

function watchDirectories(roots: Set<string>, changed: () => void) {
  using watchers = new DisposableStack();
  for (const root of roots) {
    const target = workflowDirectory(root);
    // Watching a directory alone can miss its removal or replacement.
    const paths = [root, dirname(target), target];
    while (!statSync(paths[0], { throwIfNoEntry: false })) {
      const parent = dirname(paths[0]);
      if (parent === paths[0]) break;
      paths.unshift(parent);
    }
    const base = realpathSync(paths[0]);
    for (const [index, path] of paths.entries()) {
      try {
        const directory = realpathSync(path);
        if (!inRoot(base, directory) || !statSync(directory).isDirectory())
          break;
        const child = paths[index + 1];
        const watcher = watch(directory, { recursive: !child }, (_, file) => {
          if (!child || !file || file === basename(child)) changed();
        });
        watchers.defer(() => watcher.close());
        watcher.on("error", (error) => {
          console.error(error);
          changed();
        });
      } catch (error) {
        if (
          error instanceof Error &&
          "code" in error &&
          error.code === "ENOENT"
        )
          break;
        throw error;
      }
    }
  }
  return watchers.move();
}

export async function watchWorkflows(
  cwd: string,
  checkTrust?: (cwd: string) => Promise<boolean>,
  home = homedir(),
): Promise<WorkflowCatalog> {
  const imports = workflowImports();
  const roots = new Set([cwd, home]);
  let watchers = new DisposableStack();
  const listeners = new Set<Listener>();
  const empty: WorkflowList = {
    tools: [],
    workflows: new Map(),
    resources: [],
    contents: new Map(),
  };
  let current = empty;
  let closed = false;
  let timer: NodeJS.Timeout | undefined;

  function changed() {
    if (closed) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      pending = pending
        .then(refresh)
        .catch((error) =>
          console.error("Maniple failed to reload workflows:", error),
        );
    }, debounceMs);
  }

  async function refresh() {
    if (closed) return;
    let watchError;
    try {
      const next = watchDirectories(roots, changed);
      watchers.dispose();
      watchers = next;
      // macOS starts its event stream asynchronously. Scan after it settles.
      if (process.platform === "darwin") await delay(debounceMs);
    } catch (error) {
      // A watcher failure must not bypass revocation of project trust.
      watchError = error;
    }
    if (closed) return;
    const trusted = !checkTrust || (await checkTrust(cwd).catch(() => false));
    if (closed) return;
    if (!trusted) {
      console.error(
        `Maniple skipped discovery. Codex did not confirm trust for ${cwd}.`,
      );
      await publish(empty);
    }

    if (watchError) throw watchError;
    if (trusted && !closed) await publish(await discoverWorkflows(cwd, home));
  }

  async function publish(next: WorkflowList) {
    if (closed) return;
    const tools = !isDeepStrictEqual(current.tools, next.tools);
    const resources = !isDeepStrictEqual(current.resources, next.resources);
    current = next;
    if (tools || resources) {
      for (const listener of listeners) {
        try {
          await listener({ tools, resources });
        } catch (error) {
          console.error(error);
        }
      }
    }
  }

  function close() {
    closed = true;
    clearTimeout(timer);
    watchers.dispose();
    listeners.clear();
    imports.deregister();
  }

  let pending = refresh();
  try {
    await pending;
  } catch (error) {
    close();
    throw error;
  }

  return {
    get workflows() {
      return current.workflows;
    },
    get tools() {
      return current.tools;
    },
    get resources() {
      return current.resources;
    },
    get contents() {
      return current.contents;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async [Symbol.asyncDispose]() {
      close();
      await pending;
    },
  };
}
