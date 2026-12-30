import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const repository = "AlexCawl/maniple";
export const marketplaceFile = ".agents/plugins/marketplace.json";
export const pluginFile = "plugins/maniple/.codex-plugin/plugin.json";
export const releaseDir = "dist/release";

export function json(path: string) {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function releaseFor(tag: string) {
  // npm drops build metadata. Only accept versions that round-trip unchanged.
  const match = /^v(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?$/.exec(tag);
  assert.ok(match && tag.length <= 257, "Expected v<version>");
  for (const part of match.slice(1, 4)) {
    assert.ok(
      Number.isSafeInteger(Number(part)) && !/^0\d/.test(part),
      "Invalid version",
    );
  }
  for (const id of match[4]?.split(".") ?? []) {
    assert.ok(
      /^[A-Za-z0-9-]+$/.test(id) && !/^0\d+$/.test(id),
      "Invalid prerelease",
    );
  }
  const version = tag.slice(1);
  return {
    tag,
    version,
    prerelease: Boolean(match[4]),
    registry: `https://github.com/${repository}/releases/download/${tag}/`,
    archive: `maniple-${version}.tgz`,
  };
}

export function checkRelease(
  tag: string,
  plugin = json(pluginFile),
  marketplace = json(marketplaceFile),
) {
  const release = releaseFor(tag);
  assert.equal(plugin.name, "maniple");
  assert.equal(
    plugin.version,
    release.version,
    "Tag must match plugin version",
  );
  assert.equal(marketplace.name, "maniple");
  assert.equal(marketplace.plugins.length, 1);
  const [entry] = marketplace.plugins;
  assert.equal(entry.name, plugin.name);
  assert.deepEqual(entry.source, {
    source: "npm",
    package: plugin.name,
    version: release.version,
    registry: release.registry,
  });
  return release;
}

export function metadata(
  { version, registry, archive }: ReturnType<typeof releaseFor>,
  bytes: Buffer,
) {
  const name = "maniple";
  return {
    name,
    "dist-tags": { latest: version },
    versions: {
      [version]: {
        name,
        version,
        dist: {
          tarball: registry + archive,
          integrity:
            "sha512-" + createHash("sha512").update(bytes).digest("base64"),
        },
      },
    },
  };
}
