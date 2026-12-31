import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import {
  checkRelease,
  json,
  marketplaceFile,
  marketplaceSource,
  pluginFile,
} from "../scripts/release.ts";

for (const version of ["1.2.3", "1.2.3-rc.1"]) {
  test(`tag v${version} pins only the committed marketplace`, () => {
    using temp = mkdtempDisposableSync(join(tmpdir(), "maniple tags "));
    const cwd = realpathSync(temp.path);
    const options = {
      cwd,
      env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: "1" },
      encoding: "utf8" as const,
      stdio: "pipe" as const,
    };
    function git(...args: string[]) {
      return execFileSync("git", args, options).trim();
    }
    function tagRelease(tag: string) {
      return execFileSync(
        process.execPath,
        [resolve("scripts/tag-release.ts"), tag],
        options,
      );
    }
    function write(path: string, data: string) {
      mkdirSync(join(cwd, dirname(path)), { recursive: true });
      writeFileSync(join(cwd, path), data);
    }

    git("init", "-q", "--object-format=sha256", "-b", "main");
    git("config", "user.name", "Release Tests");
    git("config", "user.email", "test@example.com");
    const manifest = json(marketplaceFile);
    manifest.plugins[0].source = marketplaceSource();
    const plugin = { ...json(pluginFile), version };
    write(marketplaceFile, JSON.stringify(manifest));
    write(pluginFile, JSON.stringify(plugin));
    git("add", marketplaceFile, pluginFile);
    git("commit", "-qm", "Release source");
    const parent = git("rev-parse", "HEAD");
    const tag = "v" + version;

    // Both entry points must reject an unprepared tag before compiling or uploading.
    for (const [file, ...args] of [
      ["package-release.ts", tag, "--require-pin"],
      ["publish-release.ts"],
    ]) {
      assert.throws(
        () =>
          execFileSync(process.execPath, [resolve("scripts", file), ...args], {
            ...options,
            env: {
              ...options.env,
              GITHUB_REPOSITORY: "AlexCawl/maniple",
              GITHUB_REF_NAME: tag,
            },
          }),
        /Release tag must pin the marketplace/,
      );
    }

    write(pluginFile, "staged changes");
    git("add", pluginFile);
    write(marketplaceFile, "unstaged changes");
    const index = git("write-tree");
    const worktrees = git("worktree", "list", "--porcelain");
    const unchanged = () => {
      assert.equal(git("branch", "--show-current"), "main");
      assert.equal(git("rev-parse", "HEAD"), parent);
      assert.equal(git("write-tree"), index);
      assert.equal(git("worktree", "list", "--porcelain"), worktrees);
      assert.equal(
        readFileSync(join(cwd, marketplaceFile), "utf8"),
        "unstaged changes",
      );
      assert.equal(
        readFileSync(join(cwd, pluginFile), "utf8"),
        "staged changes",
      );
    };
    assert.throws(() => tagRelease("v9.9.9"), /must match plugin version/);
    assert.equal(git("tag", "--list"), "");
    unchanged();

    tagRelease(tag);
    const commit = git("rev-parse", tag + "^{commit}");
    assert.equal(git("rev-parse", commit + "^"), parent);
    assert.equal(git("diff", "--name-only", parent, commit), marketplaceFile);
    const pinned = JSON.parse(git("show", tag + ":" + marketplaceFile));
    checkRelease(tag, plugin, pinned);
    assert.deepEqual(pinned, {
      ...manifest,
      plugins: [{ ...manifest.plugins[0], source: pinned.plugins[0].source }],
    });
    unchanged();

    assert.throws(() => tagRelease(tag), /already exists/);
    assert.equal(git("rev-parse", tag + "^{commit}"), commit);
    unchanged();
  });
}
