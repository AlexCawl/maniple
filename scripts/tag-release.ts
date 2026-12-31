import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkMarketplace,
  json,
  marketplaceFile,
  pluginFile,
  releaseFor,
  stageRelease,
} from "./release.ts";

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

const [tag, ...extra] = process.argv.slice(2);
assert.ok(tag && !extra.length, "Usage: npm run tag:release -- v<version>");
releaseFor(tag);
const root = process.cwd();
assert.equal(git(root, "tag", "--list", tag), "", `Tag ${tag} already exists`);
const parent = git(root, "rev-parse", "--verify", "HEAD");

// Read only committed inputs. Keep the maintainer's index out of the release.
using temp = mkdtempDisposableSync(join(tmpdir(), "maniple-tag-"));
const tree = join(temp.path, "source");
git(root, "worktree", "add", "--quiet", "--detach", tree, parent);
try {
  const file = join(tree, marketplaceFile);
  const original = json(file);
  checkMarketplace(original);
  const { marketplace } = stageRelease(
    tag,
    json(join(tree, pluginFile)),
    original,
  );
  writeFileSync(file, JSON.stringify(marketplace, null, 2) + "\n");
  git(
    tree,
    "commit",
    "-m",
    `chore(release): pin the Codex marketplace to ${tag}`,
    "--",
    marketplaceFile,
  );
  assert.equal(git(tree, "rev-parse", "HEAD^"), parent);
  assert.equal(
    git(tree, "diff", "--name-only", parent, "HEAD"),
    marketplaceFile,
  );
  git(tree, "tag", tag, "HEAD");
  console.log(`Created local tag ${tag} on ${git(tree, "rev-parse", "HEAD")}`);
} finally {
  git(root, "worktree", "remove", "--force", tree);
}
