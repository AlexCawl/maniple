import assert from "node:assert/strict";
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { exec, type ExecResult, workflow, z } from "../src/index.ts";
import { createRuntime } from "../src/runtime/runtime.ts";

const runtime = createRuntime({
  cwd: import.meta.dirname,
  harness: { createSession: () => assert.fail("Unexpected session") },
});

test("standalone commands inherit cwd and receive literal arguments", async () => {
  const args = ["a b", "$HOME", "*.ts", "a|b", ""] as const;
  const result: ExecResult = await exec(process.execPath, [
    "-e",
    "console.log(process.cwd()); console.error(JSON.stringify(process.argv.slice(1)))",
    ...args,
  ]);
  assert.deepEqual(result, {
    exitCode: 0,
    stdout: `${process.cwd()}\n`,
    stderr: `${JSON.stringify(args)}\n`,
  });
});

test("a failed command in the project can pass both streams to a nested workflow", async () => {
  const repair = workflow({
    name: "repair",
    description: "Collect failure diagnostics",
    input: z.object({ stdout: z.string(), stderr: z.string() }),
    run: ({ stdout, stderr }) => [stdout, stderr],
  });
  const verify = workflow({
    name: "verify",
    description: "Run tests in the selected project",
    input: z.object({}),
    async run() {
      const result = await exec(process.execPath, [
        "-e",
        "process.stdout.write(process.cwd()); console.error('failed'); process.exitCode = 1",
      ]);
      if (result.exitCode === 1) return repair(result);
      return [];
    },
  });

  assert.deepEqual(await runtime.run(verify, {}), [runtime.cwd, "failed\n"]);
});

test("a missing executable rejects with the launch error", async () => {
  await assert.rejects(exec(join(runtime.cwd, "missing-command")), {
    code: "ENOENT",
  });
});

test("arguments cannot override the process options", async () => {
  const options = { cwd: runtime.cwd };
  // @ts-expect-error JavaScript callers may pass an options object.
  await assert.rejects(exec("missing-command", options), TypeError);
});

test(
  "signal termination has no exit code",
  { skip: process.platform === "win32" },
  async () => {
    const result = await exec(process.execPath, [
      "-e",
      "process.kill(process.pid, 'SIGTERM')",
    ]);
    assert.equal(result.exitCode, null);
  },
);

test("aborting a run interrupts its command and prevents later launches", async () => {
  const controller = new AbortController();
  const running = runtime.run(
    () => exec(process.execPath, ["-e", "setTimeout(() => {}, 2000)"]),
    {},
    controller.signal,
  );
  controller.abort();
  await assert.rejects(running, { name: "AbortError" });
  await assert.rejects(
    runtime.run(() => exec("missing-command"), {}, controller.signal),
    { name: "AbortError" },
  );
});

test("a failed run stops its parallel command before reporting failure", async (t) => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "maniple exec "));
  const ready = join(dir.path, "pid");
  const failure = Promise.withResolvers<never>();
  const running = runtime.run(
    async () =>
      Promise.all([
        exec(process.execPath, [
          "-e",
          'require("node:fs").writeFileSync(process.argv[1], String(process.pid)); setTimeout(() => {}, 5000)',
          ready,
        ]),
        failure.promise,
      ]),
    {},
  );
  const child = await t.waitFor(() => {
    const pid = Number(readFileSync(ready, "utf8"));
    assert.ok(pid > 0);
    return pid;
  });
  failure.reject(new Error("Review failed"));
  await assert.rejects(running, /Review failed/);
  assert.throws(() => process.kill(child, 0), { code: "ESRCH" });
});

test(
  "cancellation waits for a parallel child that ignores SIGTERM",
  { skip: process.platform === "win32" },
  async (t) => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "maniple exec "));
    const ready = join(dir.path, "pid");
    const controller = new AbortController();
    const running = runtime.run(
      async () =>
        Promise.all([
          exec(process.execPath, ["-e", "setTimeout(() => {}, 5000)"]),
          exec(process.execPath, [
            "-e",
            `
        process.on("SIGTERM", () => {});
        require("node:fs").writeFileSync(process.argv[1], String(process.pid));
        setTimeout(() => {}, 5000);
      `,
            ready,
          ]),
        ]),
      {},
      controller.signal,
    );
    const pid = await t.waitFor(() => {
      const value = Number(readFileSync(ready, "utf8"));
      assert.ok(value > 0);
      return value;
    });
    controller.abort();
    await assert.rejects(running, { name: "AbortError" });
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  },
);
