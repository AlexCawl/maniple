import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

export const repository = "AlexCawl/maniple";
export const marketplaceFile = ".agents/plugins/marketplace.json";
export const pluginFile = "plugins/maniple/.codex-plugin/plugin.json";
export const releaseDir = "dist/release";

export function json(path: string) {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function writeJson(path: string, value: object) {
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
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

export type Release = ReturnType<typeof releaseFor>;

export function marketplaceSource(release?: Release) {
  return {
    source: "npm",
    package: "maniple",
    version: release?.version ?? "latest",
    registry:
      release?.registry ??
      `https://github.com/${repository}/releases/latest/download/`,
  };
}

export function checkMarketplace(
  marketplace = json(marketplaceFile),
  release?: Release,
) {
  assert.equal(marketplace.name, "maniple");
  assert.equal(marketplace.plugins.length, 1);
  const [entry] = marketplace.plugins;
  assert.equal(entry.name, "maniple");
  assert.deepEqual(entry.source, marketplaceSource(release));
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
  assert.notEqual(
    marketplace.plugins[0]?.source?.version,
    "latest",
    "Release tag must pin the marketplace. Prepare it with npm run tag:release.",
  );
  checkMarketplace(marketplace, release);
  return release;
}

// Local builds run on main or from a tagged checkout. Only stage a copy.
export function stageRelease(
  tag: string,
  plugin = json(pluginFile),
  marketplace = json(marketplaceFile),
) {
  const pinned = structuredClone(marketplace);
  const [entry] = pinned.plugins;
  if (entry.source.version === "latest") {
    checkMarketplace(marketplace);
    entry.source = marketplaceSource(releaseFor(tag));
  }
  return { release: checkRelease(tag, plugin, pinned), marketplace: pinned };
}

export function metadata(
  { version, registry, archive }: Release,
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
