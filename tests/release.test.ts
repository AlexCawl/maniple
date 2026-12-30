import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { launchManifest } from "../scripts/package-plugin.ts";
import {
  checkRelease,
  json,
  marketplaceFile,
  pluginFile,
  releaseFor,
} from "../scripts/release.ts";

test("release tags identify exact npm versions", () => {
  assert.equal(releaseFor("v1.2.3").prerelease, false);
  assert.equal(releaseFor("v1.2.3-rc.1").prerelease, true);
  for (const tag of [
    "1.2.3",
    "v1",
    "v01.2.3",
    "v1.2.3-01",
    "v1.2.3-rc..0",
    "v1.2.3+build",
    "v1.2.3/other",
    "v1.2.3;exit",
  ]) {
    assert.throws(() => releaseFor(tag), { name: "AssertionError" }, tag);
  }
});

test("the public marketplace pins the plugin and its own release", () => {
  const plugin = json(pluginFile);
  const tag = "v" + plugin.version;
  const release = checkRelease(tag);
  assert.equal(
    release.registry,
    `https://github.com/AlexCawl/maniple/releases/download/${tag}/`,
  );
  assert.throws(() => checkRelease(tag, { ...plugin, version: "9.8.7" }));
  for (const change of [
    { version: "9.8.7" },
    { registry: release.registry.replace(tag, "v9.8.7") },
    { package: "other" },
    { source: "local" },
  ]) {
    const marketplace = json(marketplaceFile);
    Object.assign(marketplace.plugins[0].source, change);
    assert.throws(() => checkRelease(tag, plugin, marketplace));
  }
});

test("each launcher executes only its installed server and forwards plugin flags", () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "plugin cache "));
  const { version } = json(pluginFile);
  for (const name of ["maniple-local", "maniple"]) {
    const server = join(
      temp.path,
      "plugins/cache",
      name,
      "maniple",
      version,
      "dist/mcp/stdio.js",
    );
    mkdirSync(dirname(server), { recursive: true });
    writeFileSync(
      server,
      `console.log(JSON.stringify(["${name}", ...process.argv.slice(1)]))`,
    );
    const { command, args } = launchManifest(name, version).mcpServers.maniple;
    const output = execFileSync(command, args, {
      cwd: temp.path,
      env: { PATH: process.env.PATH, CODEX_HOME: temp.path },
      encoding: "utf8",
    });
    assert.deepEqual(JSON.parse(output), [
      name,
      "--codex-plugin",
      "--codex-read-only",
    ]);
  }
});
