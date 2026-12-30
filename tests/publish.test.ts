import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { publish, verifiedAsset } from "../scripts/publish-release.ts";
import { releaseFor } from "../scripts/release.ts";

const commit = "a".repeat(64);
const other = "b".repeat(64);

function fixture(
  tag: string,
  fault?: "duplicate" | "moved" | "changed" | "upload" | "digest",
) {
  const release = releaseFor(tag);
  const assets = ["maniple", release.archive].map((name) => {
    const bytes = Buffer.from(name);
    return verifiedAsset(
      name,
      bytes,
      createHash("sha256").update(bytes).digest("hex"),
    );
  });
  const uploads: object[] = [];
  const writes: string[] = [];
  const draft = { tag_name: tag, id: 17, draft: true, assets: uploads };
  const api = "https://api.github.com/repos/AlexCawl/maniple";
  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method;
    assert.equal(
      new Headers(init?.headers).get("Authorization"),
      "Bearer test",
    );
    if (method !== "GET") writes.push(method! + " " + url.pathname);
    if (url.href === api + "/git/ref/tags/" + tag) {
      const changed =
        fault === "moved" || (fault === "changed" && uploads.length === 2);
      const object = release.prerelease
        ? { type: "tag", sha: other }
        : { type: "commit", sha: changed ? other : commit };
      return Response.json({ object });
    }
    if (url.href === api + "/git/tags/" + other)
      return Response.json({ object: { type: "commit", sha: commit } });
    if (url.href === api + "/releases?per_page=100&page=1") {
      return Response.json(fault === "duplicate" ? [draft] : []);
    }
    if (url.href === api + "/releases" && method === "POST") {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.tag_name, tag);
      assert.equal(body.target_commitish, commit);
      assert.equal(
        body.body.split("```sh\n")[1].split("\n```")[0],
        `codex plugin marketplace add AlexCawl/maniple --ref ${tag}\ncodex plugin add maniple@maniple`,
      );
      assert.equal(body.draft, true);
      assert.equal(body.prerelease, release.prerelease);
      return Response.json(draft);
    }
    if (
      url.origin + url.pathname ===
      "https://uploads.github.com/repos/AlexCawl/maniple/releases/17/assets"
    ) {
      assert.equal(method, "POST");
      const { name, bytes, digest } = assets[uploads.length];
      assert.equal(url.searchParams.get("name"), name);
      assert.deepEqual(init?.body, bytes);
      if (fault === "upload" && uploads.length === 1)
        return new Response("Upload failed", { status: 502 });
      uploads.push({
        name,
        state: "uploaded",
        size: bytes.length,
        digest: fault === "digest" ? "sha256:wrong" : digest,
      });
      return Response.json(uploads.at(-1));
    }
    assert.equal(url.href, api + "/releases/17");
    if (method === "GET") return Response.json(draft);
    assert.equal(method, "PATCH");
    assert.equal(uploads.length, 2);
    assert.deepEqual(JSON.parse(String(init?.body)), {
      draft: false,
      prerelease: release.prerelease,
      make_latest: release.prerelease ? "false" : "true",
    });
    return Response.json({ ...draft, draft: false, html_url: "published" });
  };
  return {
    writes,
    run: () => publish(release, commit, assets, "test", request),
  };
}

for (const tag of ["v1.0.0", "v1.0.0-rc.1"]) {
  test("publish an audited draft for " + tag, async () => {
    const { writes, run } = fixture(tag);
    assert.equal(await run(), "published");
    assert.equal(writes.length, 4);
  });
}

for (const [fault, error, expectedWrites] of [
  ["duplicate", /already exists/, 0],
  ["moved", /tag moved/, 0],
  ["changed", /tag moved/, 3],
  ["upload", /502/, 3],
  ["digest", /maniple/, 3],
] as const) {
  test("no publication after " + fault, async () => {
    const { writes, run } = fixture("v1.0.0", fault);
    await assert.rejects(run, error);
    assert.equal(writes.length, expectedWrites);
    assert.ok(writes.every((write) => write.startsWith("POST ")));
  });
}

test("refuse an asset changed during transfer between jobs", () => {
  assert.throws(
    () => verifiedAsset("maniple", Buffer.from("changed"), "0".repeat(64)),
    /digest/,
  );
});
