import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { buildPlugin, launchManifest } from "./package-plugin.ts";
import {
  checkRelease,
  json,
  metadata,
  releaseDir,
  stageRelease,
} from "./release.ts";

const [tag, ...options] = process.argv.slice(2);
if (options.length) assert.deepEqual(options, ["--require-pin"]);
const release = options.length ? checkRelease(tag) : stageRelease(tag).release;
const local = buildPlugin();
using temp = mkdtempDisposableSync("dist/pack-");
const plugin = join(temp.path, "plugin");
cpSync(local, plugin, { recursive: true });

function write(path: string, value: object) {
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
}

const packageFile = join(plugin, "package.json");
const pkg = json(packageFile);
assert.equal(pkg.name, "maniple");
assert.equal(pkg.version, release.version);
write(packageFile, { ...pkg, private: true, bundleDependencies: true });
write(join(plugin, ".mcp.json"), launchManifest("maniple", release.version));

rmSync(releaseDir, { recursive: true, force: true });
mkdirSync(releaseDir);
execFileSync(
  "npm",
  [
    "pack",
    "--offline",
    "--ignore-scripts",
    "--silent",
    "--pack-destination",
    resolve(releaseDir),
  ],
  { cwd: plugin },
);
const archive = join(releaseDir, release.archive);
execFileSync("tar", ["-xzf", archive, "-C", temp.path]);
const unpacked = join(temp.path, "package");
// npm may omit hidden files or dependencies even if staging succeeded.
for (const file of readdirSync(plugin, { recursive: true, encoding: "utf8" })) {
  const original = join(plugin, file);
  if (statSync(original).isFile()) {
    assert.ok(
      readFileSync(original).equals(readFileSync(join(unpacked, file))),
      `Changed file: ${file}`,
    );
  }
}
write(join(releaseDir, "maniple"), metadata(release, readFileSync(archive)));
console.log(`Verified ${archive} and ${releaseDir}/maniple`);
