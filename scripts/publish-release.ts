import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  checkRelease,
  metadata,
  releaseDir,
  releaseFor,
  repository,
} from "./release.ts";

type Release = ReturnType<typeof releaseFor>;
type Asset = { name: string; bytes: Buffer; digest: string };
type GitRef = { object: { type: string; sha: string } };
type GitHubRelease = {
  id: number;
  tag_name: string;
  draft: boolean;
  html_url: string;
  assets: { name: string; state: string; digest: string; size: number }[];
};

function releaseNotes(tag: string) {
  return [
    "## Install Maniple in Codex",
    "",
    "Use Git with SHA-256 support, Node.js 24.12.0 or later, npm and Codex CLI on `PATH`.",
    "",
    "```sh",
    `codex plugin marketplace add ${repository} --ref ${tag}`,
    "codex plugin add maniple@maniple",
    "```",
    "",
    "Codex downloads the complete plugin from this release during installation.",
    `See [setup, upgrades and rollback](https://github.com/${repository}/blob/${tag}/README.md#install-the-codex-plugin).`,
  ].join("\n");
}

export function verifiedAsset(
  name: string,
  bytes: Buffer,
  expected: string,
): Asset {
  const sha = createHash("sha256").update(bytes).digest("hex");
  assert.equal(sha, expected, `Unexpected build digest for ${name}`);
  return { name, bytes, digest: "sha256:" + sha };
}

export async function publish(
  release: Release,
  commit: string,
  assets: Asset[],
  token: string,
  request = fetch,
) {
  const { tag, prerelease } = release;
  assert.match(commit, /^[0-9a-f]{64}$/);
  assert.ok(token, "Missing GitHub token");
  assert.deepEqual(
    assets.map((a) => a.name),
    ["maniple", release.archive],
  );
  async function github<T>(path: string, method = "GET", data?: object) {
    const upload = Buffer.isBuffer(data);
    const host = upload ? "uploads.github.com" : "api.github.com";
    const response = await request(
      `https://${host}/repos/${repository}${path}`,
      {
        method,
        redirect: "error",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: "Bearer " + token,
          "Content-Type": upload
            ? "application/octet-stream"
            : "application/json",
        },
        body: upload ? data : JSON.stringify(data),
      },
    );
    if (!response.ok)
      throw new Error(
        `${method} ${path} returned ${response.status}: ${await response.text()}`,
      );
    return (await response.json()) as T;
  }

  async function verifyTag() {
    let { object } = await github<GitRef>("/git/ref/tags/" + tag);
    if (object.type === "tag") {
      const annotated = await github<GitRef>("/git/tags/" + object.sha);
      object = annotated.object;
    }
    assert.equal(object.type, "commit");
    assert.equal(object.sha, commit, "Release tag moved");
  }
  await verifyTag();
  // Listing with write access includes leftover drafts from failed runs.
  for (let page = 1; ; page++) {
    const releases = await github<GitHubRelease[]>(
      "/releases?per_page=100&page=" + page,
    );
    for (const existing of releases) {
      assert.notEqual(
        existing.tag_name,
        tag,
        "Release or draft already exists",
      );
    }
    if (releases.length < 100) break;
  }
  const draft = await github<GitHubRelease>("/releases", "POST", {
    tag_name: tag,
    target_commitish: commit,
    name: "Maniple " + tag,
    body: releaseNotes(tag),
    draft: true,
    prerelease,
  });
  assert.equal(draft.draft, true);
  assert.equal(draft.tag_name, tag);
  const path = "/releases/" + draft.id;
  for (const asset of assets) {
    await github(
      path + "/assets?name=" + encodeURIComponent(asset.name),
      "POST",
      asset.bytes,
    );
  }

  const staged = await github<GitHubRelease>(path);
  assert.equal(staged.draft, true);
  assert.equal(staged.tag_name, tag);
  assert.equal(staged.assets.length, assets.length);
  for (const { name, bytes, digest } of assets) {
    const asset = staged.assets.find((entry) => entry.name === name);
    assert.equal(asset?.state, "uploaded", name);
    assert.equal(asset.size, bytes.length, name);
    assert.equal(asset.digest, digest, name);
  }
  await verifyTag();
  const published = await github<GitHubRelease>(path, "PATCH", {
    draft: false,
    prerelease,
    make_latest: prerelease ? "false" : "true",
  });
  assert.equal(published.draft, false);
  return published.html_url;
}

if (import.meta.main) {
  const env = process.env;
  assert.equal(env.GITHUB_REPOSITORY, repository);
  const release = checkRelease(env.GITHUB_REF_NAME!);
  const archive = verifiedAsset(
    release.archive,
    readFileSync(join(releaseDir, release.archive)),
    env.ARCHIVE_SHA256!,
  );
  const index = verifiedAsset(
    "maniple",
    readFileSync(join(releaseDir, "maniple")),
    env.METADATA_SHA256!,
  );
  assert.deepEqual(
    JSON.parse(index.bytes.toString()),
    metadata(release, archive.bytes),
  );
  console.log(
    await publish(
      release,
      env.GITHUB_SHA!,
      [index, archive],
      env.GITHUB_TOKEN!,
    ),
  );
}
