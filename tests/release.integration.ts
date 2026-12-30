import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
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
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import {
  checkRelease,
  json,
  marketplaceFile,
  pluginFile,
  releaseDir,
  repository,
} from "../scripts/release.ts";

const run = promisify(execFile);
const release = checkRelease("v" + json(pluginFile).version);
const { version, tag, archive, registry } = release;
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

function taggedMarketplace(base: string, origin: string) {
  const repo = join(base, "source");
  const path = join(repo, marketplaceFile);
  mkdirSync(dirname(path), { recursive: true });
  const manifest = json(marketplaceFile);
  manifest.plugins[0].source.registry = registry.replace(
    "https://github.com",
    origin,
  );
  writeFileSync(path, JSON.stringify(manifest));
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
  git("init", "-q", "--object-format=sha256", "-b", "main");
  git("add", marketplaceFile);
  git("commit", "-qm", "Release");
  git("tag", tag);
  // A checkout that ignores --ref must fail.
  git("rm", "-q", marketplaceFile);
  git("commit", "-qm", "Remove marketplace");
  return pathToFileURL(repo).href;
}

function checkFiles(base: string, installed: string) {
  execFileSync("tar", ["-xzf", join(releaseDir, archive), "-C", base]);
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

for (const corrupt of [true, false]) {
  test(
    corrupt
      ? "Codex rejects a mismatched release digest"
      : "Codex installs the pinned GitHub assets and runs offline",
    { timeout: 90_000 },
    async () => {
      using temp = mkdtempDisposableSync(join(tmpdir(), "maniple-release-"));
      const base = realpathSync(temp.path);
      const bytes = readFileSync(join(releaseDir, archive));
      const metadata = json(join(releaseDir, "maniple"));
      const dist = metadata.versions[version].dist;
      assert.equal(dist.tarball, registry + archive);
      assert.equal(
        dist.integrity,
        "sha512-" + createHash("sha512").update(bytes).digest("base64"),
      );
      if (corrupt)
        dist.integrity = "sha512-" + Buffer.alloc(64).toString("base64");
      const prefix = new URL(registry).pathname;
      const requests = new Set<string>();
      await using server = createServer(certificate(base), (req, res) => {
        const path = req.url!;
        requests.add(path);
        if (path === prefix + "maniple") res.end(JSON.stringify(metadata));
        else if (path === prefix + archive) res.end(bytes);
        else res.writeHead(404).end();
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const addr = server.address();
      assert.ok(addr && typeof addr === "object");
      const origin = "https://127.0.0.1:" + addr.port;
      dist.tarball = dist.tarball.replace("https://github.com", origin);
      const repo = taggedMarketplace(base, origin);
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
      const registered = await codex(
        "marketplace",
        "add",
        repository,
        "--ref",
        tag,
      );
      assert.equal(registered.marketplaceName, "maniple");
      assert.equal(requests.size, 0);
      assert.ok(!existsSync(cache));
      const install = codex("add", plugin);
      const path = join(home, "plugins/cache/maniple/maniple", version);
      if (corrupt) {
        await assert.rejects(install, /integrity|checksum/i);
        assert.ok(!existsSync(path));
        assert.ok(
          !readFileSync(join(home, "config.toml"), "utf8").includes(plugin),
        );
      } else {
        const installed = await install;
        assert.equal(installed.pluginId, plugin);
        assert.equal(installed.version, version);
        assert.equal(installed.installedPath, path);
        checkFiles(base, path);
        verifyOffline(base, home);
        await codex("remove", plugin);
        await codex("marketplace", "remove", "maniple");
        assert.doesNotMatch(
          readFileSync(join(home, "config.toml"), "utf8"),
          /maniple/,
        );
      }
      assert.deepEqual(
        requests,
        new Set([prefix + "maniple", prefix + archive]),
      );
      const logs = join(cache, "_logs");
      for (const file of readdirSync(logs)) {
        const log = readFileSync(join(logs, file), "utf8");
        assert.doesNotMatch(log, /registry\.npmjs\.org/);
        for (const [, url] of log.matchAll(/http fetch GET \d+ (\S+)/g)) {
          assert.equal(new URL(url).origin, origin);
        }
      }
    },
  );
}
