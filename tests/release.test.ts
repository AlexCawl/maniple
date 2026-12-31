import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { launchManifest } from "../scripts/package-plugin.ts";
import {
  checkMarketplace,
  checkRelease,
  json,
  marketplaceFile,
  marketplaceSource,
  pluginFile,
  releaseFor,
  stageRelease,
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

test("the default marketplace resolves only the Latest metadata on GitHub", () => {
  const marketplace = json(marketplaceFile);
  const entry = marketplace.plugins[0];
  entry.source = marketplaceSource();
  assert.deepEqual(entry.source, {
    source: "npm",
    package: "maniple",
    version: "latest",
    registry: "https://github.com/AlexCawl/maniple/releases/latest/download/",
  });
  checkMarketplace(marketplace);
  const release = releaseFor("v1.2.3");
  assert.throws(() => checkMarketplace(marketplace, release));
  for (const change of [
    { version: release.version },
    { registry: release.registry },
  ]) {
    entry.source = { ...marketplaceSource(), ...change };
    assert.throws(() => checkMarketplace(marketplace));
    assert.throws(() => checkMarketplace(marketplace, release));
  }
});

test("a tagged marketplace pins the plugin and its own release", () => {
  const plugin = json(pluginFile);
  const tag = "v" + plugin.version;
  const pinned = json(marketplaceFile);
  pinned.plugins[0].source = marketplaceSource(releaseFor(tag));
  const release = checkRelease(tag, plugin, pinned);
  assert.throws(() => checkMarketplace(pinned));
  assert.equal(
    release.registry,
    `https://github.com/AlexCawl/maniple/releases/download/${tag}/`,
  );
  assert.throws(() =>
    checkRelease(tag, { ...plugin, version: "9.8.7" }, pinned),
  );
  for (const change of [
    { version: "9.8.7" },
    { registry: release.registry.replace(tag, "v9.8.7") },
    { package: "other" },
    { source: "local" },
  ]) {
    const marketplace = structuredClone(pinned);
    Object.assign(marketplace.plugins[0].source, change);
    assert.throws(() => checkRelease(tag, plugin, marketplace));
  }
});

test("staging the checkout yields an exact pin without changing the source", () => {
  const plugin = json(pluginFile);
  const tag = "v" + plugin.version;
  const checkout = json(marketplaceFile);
  const { marketplace, release } = stageRelease(tag, plugin, checkout);
  assert.deepEqual(checkout, json(marketplaceFile));
  assert.deepEqual(checkRelease(tag, plugin, marketplace), release);
  assert.deepEqual(
    stageRelease(tag, plugin, marketplace).marketplace,
    marketplace,
  );
  const mixed = structuredClone(marketplace);
  mixed.plugins[0].source.version = "latest";
  assert.throws(() => stageRelease(tag, plugin, mixed));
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
