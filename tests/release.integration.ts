import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import {
  json,
  marketplaceFile,
  marketplaceSource,
  metadata,
  type Release,
  releaseFor,
  pluginFile,
  releaseDir,
  repository,
  stageRelease,
} from "../scripts/release.ts";

const run = promisify(execFile);
const { release } = stageRelease("v" + json(pluginFile).version);
const plugin = "maniple@maniple";

function certificate(base: string) {
  const cert = join(base, "test.crt");
  const key = join(base, "test.key");
  writeFileSync(
    join(base, "openssl.cnf"),
    `[req]
distinguished_name=dn
x509_extensions=ext
[dn]
[ext]
subjectAltName=IP:127.0.0.1
`,
  );
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-config",
      "openssl.cnf",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { cwd: base, stdio: "pipe" },
  );
  return { cert: readFileSync(cert), key: readFileSync(key) };
}

function marketplaceRepo(base: string, origin: string, releases: Release[]) {
  const repo = join(base, "source");
  const path = join(repo, marketplaceFile);
  mkdirSync(dirname(path), { recursive: true });
  function git(...args: string[]) {
    execFileSync(
      "git",
      ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
      {
        cwd: repo,
        env: { PATH: process.env.PATH, HOME: base, GIT_CONFIG_NOSYSTEM: "1" },
      },
    );
  }
  function commit(target?: Release) {
    const manifest = json(marketplaceFile);
    const source = marketplaceSource(target);
    source.registry = source.registry.replace("https://github.com", origin);
    manifest.plugins[0].source = source;
    writeFileSync(path, JSON.stringify(manifest));
    git("add", marketplaceFile);
    git("commit", "-qm", target?.tag ?? "Latest");
  }
  git("init", "-q", "--object-format=sha256", "-b", "main");
  for (const target of releases) {
    commit(target);
    git("tag", target.tag);
  }
  commit();
  return pathToFileURL(repo).href;
}

// Only the staged release runs the full MCP tests. Small packages give the
// other tags distinct versions and contents without rebuilding the SDK.
function sampleArchive(base: string, target: Release) {
  const folder = join(base, target.version, "package");
  mkdirSync(join(folder, ".codex-plugin"), { recursive: true });
  const pkg = { name: "maniple", version: target.version };
  writeFileSync(join(folder, "package.json"), JSON.stringify(pkg));
  writeFileSync(
    join(folder, ".codex-plugin/plugin.json"),
    JSON.stringify({
      ...pkg,
      description: "Release fixture",
      skills: "./skills/",
    }),
  );
  cpSync("plugins/maniple/skills", join(folder, "skills"), { recursive: true });
  return execFileSync("tar", ["-czf", "-", "-C", dirname(folder), "package"], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
  });
}

function checkFiles(base: string, installed: string) {
  execFileSync("tar", ["-xzf", join(releaseDir, release.archive), "-C", base]);
  const unpacked = join(base, "package");
  const files = (root: string) =>
    readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((f) => statSync(join(root, f)).isFile())
      .sort();
  const expected = files(unpacked);
  assert.deepEqual(files(installed), expected);
  for (const name of expected) {
    assert.ok(
      readFileSync(join(installed, name)).equals(
        readFileSync(join(unpacked, name)),
      ),
      name,
    );
  }
}

function verifyOffline(base: string, home: string) {
  const bin = join(base, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "npm"),
    '#!/bin/sh\ntouch "$(dirname "$0")/attempted"\nexit 95\n',
    { mode: 0o755 },
  );
  const [command, ...args] =
    process.platform === "darwin"
      ? [
          "sandbox-exec",
          "-p",
          '(version 1)(allow default)(deny network-outbound (remote ip "*:*"))',
        ]
      : ["unshare", "--user", "--map-root-user", "--net", "--"];
  execFileSync(
    command,
    [...args, process.execPath, "--test", "tests/plugin.integration.ts"],
    {
      env: {
        HOME: base,
        PATH: bin + ":" + process.env.PATH,
        MANIPLE_TEST_RELEASE_PROFILE: home,
      },
      stdio: "inherit",
      timeout: 60_000,
    },
  );
  assert.ok(!existsSync(join(bin, "attempted")), "Offline use invoked npm");
}

const older = releaseFor("v0.1.0");
const stable = release.prerelease ? releaseFor("v0.2.0") : release;
const preview = release.prerelease ? release : releaseFor("v1.0.0-rc.1");
const releases = [older, stable, preview];
const latestPath = new URL(marketplaceSource().registry).pathname + "maniple";
function assetPath(target: Release, file = "maniple") {
  return new URL(target.registry).pathname + file;
}

async function fixture(t: TestContext) {
  const temp = mkdtempDisposableSync(join(tmpdir(), "maniple-release-"));
  const base = realpathSync(temp.path);
  const bytes = readFileSync(join(releaseDir, release.archive));
  const index = json(join(releaseDir, "maniple"));
  assert.deepEqual(index, metadata(release, bytes));
  const files = new Map<string, Buffer>();
  const requests: string[] = [];
  const state: { latest: Release; nextLatest?: Release } = { latest: older };
  const server = createServer(certificate(base), (req, res) => {
    const path = req.url!;
    requests.push(path);
    // npm may read metadata more than once. Move Latest at the boundary
    // between resolving the metadata and serving the requested archive.
    if (path.endsWith(".tgz") && state.nextLatest) {
      state.latest = state.nextLatest;
    }
    if (path === latestPath) {
      res
        .writeHead(302, {
          location: assetPath(state.latest),
          "cache-control": "no-cache",
        })
        .end();
      return;
    }
    const file = files.get(path);
    if (file) res.end(file);
    else res.writeHead(404).end();
  });
  t.after(async () => {
    await server[Symbol.asyncDispose]();
    temp.remove();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const origin = "https://127.0.0.1:" + addr.port;
  for (const target of releases) {
    const archive = target === release ? bytes : sampleArchive(base, target);
    const info = target === release ? index : metadata(target, archive);
    const dist = info.versions[target.version].dist;
    dist.tarball = dist.tarball.replace("https://github.com", origin);
    files.set(assetPath(target), Buffer.from(JSON.stringify(info)));
    files.set(assetPath(target, target.archive), archive);
  }
  const repo = marketplaceRepo(base, origin, releases);
  const home = join(base, "profile");
  const cache = join(base, "npm-cache");
  mkdirSync(home);
  const env = {
    PATH: process.env.PATH,
    HOME: base,
    USERPROFILE: base,
    CODEX_HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_ALLOW_PROTOCOL: "file",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `url.${repo}.insteadOf`,
    GIT_CONFIG_VALUE_0: `https://github.com/${repository}.git`,
    NODE_EXTRA_CA_CERTS: join(base, "test.crt"),
    npm_config_cache: cache,
    npm_config_fetch_retries: "0",
    npm_config_update_notifier: "false",
    npm_config_proxy: "http://127.0.0.1:1",
    npm_config_noproxy: "127.0.0.1",
  };
  async function codex(...args: string[]) {
    const { stdout } = await run("codex", ["plugin", ...args, "--json"], {
      cwd: base,
      env,
      timeout: 30_000,
    });
    return JSON.parse(stdout);
  }
  async function register(tag?: string) {
    const registered = await codex(
      "marketplace",
      "add",
      repository,
      ...(tag ? ["--ref", tag] : []),
    );
    assert.equal(registered.marketplaceName, "maniple");
    assert.equal(requests.length, 0);
    assert.ok(!existsSync(cache));
  }
  function checkLogs() {
    const logs = join(cache, "_logs");
    for (const file of readdirSync(logs)) {
      const log = readFileSync(join(logs, file), "utf8");
      assert.doesNotMatch(log, /registry\.npmjs\.org/);
      for (const [, url] of log.matchAll(/http fetch GET \d+ (\S+)/g)) {
        assert.equal(new URL(url).origin, origin);
      }
    }
  }
  async function install(target: Release, mode: "latest" | "pinned") {
    requests.length = 0;
    const installed = await codex("add", plugin);
    const path = join(home, "plugins/cache/maniple/maniple", target.version);
    assert.equal(installed.pluginId, plugin);
    assert.equal(installed.version, target.version);
    assert.equal(installed.installedPath, path);
    assert.equal(
      json(join(path, ".codex-plugin/plugin.json")).version,
      target.version,
    );
    const expected = [assetPath(target), assetPath(target, target.archive)];
    if (mode === "latest") expected.push(latestPath);
    assert.deepEqual(new Set(requests), new Set(expected));
    checkLogs();
    if (target === release) {
      checkFiles(base, path);
      verifyOffline(base, home);
    }
    await codex("remove", plugin);
  }
  async function uninstall() {
    await codex("marketplace", "remove", "maniple");
    assert.doesNotMatch(
      readFileSync(join(home, "config.toml"), "utf8"),
      /maniple/,
    );
  }
  return {
    state,
    register,
    install,
    uninstall,
    cache,
    home,
    files,
    requests,
    codex,
    checkLogs,
  };
}

test(
  "Latest is resolved at installation, including after a cached install",
  { timeout: 120_000 },
  async (t) => {
    const f = await fixture(t);
    await f.register();
    await f.install(older, "latest");
    assert.ok(existsSync(join(f.cache, "_cacache")));
    f.state.latest = stable;
    await f.install(stable, "latest");
    await f.uninstall();
  },
);

for (const target of releases) {
  test(
    "an explicit tag installs " + target.tag + " without consulting Latest",
    { timeout: 120_000 },
    async (t) => {
      const f = await fixture(t);
      await f.register(target.tag);
      f.state.latest = target === stable ? older : stable;
      await f.install(target, "pinned");
      await f.uninstall();
    },
  );
}

test("moving Latest during the transfer keeps the selected archive", async (t) => {
  const f = await fixture(t);
  await f.register();
  f.state.nextLatest = stable;
  await f.install(older, "latest");
  assert.equal(f.state.latest, stable);
  assert.ok(
    f.requests.indexOf(assetPath(older)) <
      f.requests.indexOf(assetPath(older, older.archive)),
  );
});

test("an unknown ref never falls back to the default branch", async (t) => {
  const f = await fixture(t);
  await assert.rejects(f.register("v9.9.9"), /v9\.9\.9/);
  assert.deepEqual(f.requests, []);
  assert.ok(!existsSync(f.cache));
});

for (const mode of ["latest", "pinned"]) {
  for (const fault of [
    "missing metadata",
    "missing archive",
    "bad integrity",
  ]) {
    test(mode + " fails without fallback on " + fault, async (t) => {
      const f = await fixture(t);
      const target = mode === "latest" ? older : preview;
      const path = assetPath(target);
      const archive = assetPath(target, target.archive);
      await f.register(mode === "latest" ? undefined : target.tag);
      if (fault === "bad integrity") {
        const index = JSON.parse(f.files.get(path)!.toString());
        index.versions[target.version].dist.integrity =
          "sha512-" + Buffer.alloc(64).toString("base64");
        f.files.set(path, Buffer.from(JSON.stringify(index)));
      } else {
        f.files.delete(fault === "missing metadata" ? path : archive);
      }
      await assert.rejects(
        f.codex("add", plugin),
        fault === "bad integrity" ? /integrity|checksum/i : /404|not found/i,
      );
      const expected = [path];
      if (mode === "latest") expected.push(latestPath);
      if (fault !== "missing metadata") expected.push(archive);
      assert.deepEqual(new Set(f.requests), new Set(expected));
      assert.ok(
        !existsSync(
          join(f.home, "plugins/cache/maniple/maniple", target.version),
        ),
      );
      assert.ok(
        !readFileSync(join(f.home, "config.toml"), "utf8").includes(plugin),
      );
      f.checkLogs();
    });
  }
}
