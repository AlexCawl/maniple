import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { json, pluginFile, releaseFor, writeJson } from "./release.ts";

export function launchManifest(marketplace: string, version: string) {
  // Native Codex launches stdio in the thread directory and leaves PLUGIN_ROOT literal.
  const entry = `plugins/cache/${marketplace}/maniple/${version}/dist/mcp/stdio.js`;
  const bootstrap = `import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const home = process.env.CODEX_HOME || join(homedir(), '.codex');
await import(pathToFileURL(join(home, '${entry}')));`;
  return {
    mcpServers: {
      maniple: {
        command: "node",
        tool_timeout_sec: 3600,
        args: [
          "--input-type=module",
          "--eval",
          bootstrap,
          "--",
          "--codex-plugin",
        ],
        env_vars: ["CODEX_HOME"],
      },
    },
  };
}

export function buildPlugin() {
  const { version } = json(pluginFile);
  releaseFor("v" + version);
  const { name, type, engines, exports, dependencies } = json("package.json");
  const marketplace = json("plugins/marketplace.json");
  const release = `maniple-${version}`;
  const root = join("dist", release);
  const plugin = join(root, "plugins", name);
  const manifests = join(root, ".agents", "plugins");

  rmSync(root, { force: true, recursive: true });
  mkdirSync(manifests, { recursive: true });
  copyFileSync("plugins/marketplace.json", join(manifests, "marketplace.json"));
  cpSync("plugins/maniple", plugin, { recursive: true });
  execFileSync(
    process.execPath,
    [
      "node_modules/typescript/bin/tsc",
      "-p",
      "tsconfig.build.json",
      "--outDir",
      join(plugin, "dist"),
    ],
    { stdio: "inherit" },
  );

  writeJson(join(plugin, "package.json"), {
    name,
    version,
    type,
    engines,
    exports,
    imports: { "#plugin": "./.codex-plugin/plugin.json" },
    dependencies,
  });
  const packages: Record<string, { dev?: boolean }> =
    json("package-lock.json").packages;
  for (const [path, entry] of Object.entries(packages)) {
    if (path && !entry.dev)
      cpSync(path, join(plugin, path), { recursive: true });
  }

  writeJson(
    join(plugin, ".mcp.json"),
    launchManifest(marketplace.name, version),
  );

  execFileSync("tar", ["-czf", `${root}.tar.gz`, "-C", "dist", release], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
  });
  console.log(`${root}.tar.gz`);
  return plugin;
}

if (import.meta.main) buildPlugin();
