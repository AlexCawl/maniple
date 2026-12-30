---
name: workflow-authoring
description: Create, edit or debug a Maniple TypeScript workflow in .agents/workflows, including Zod inputs, agent calls, commands and MCP discovery. For an existing workflow invocation, use its MCP tool directly.
---

# Write a Maniple workflow

Find the project root used by the Maniple server. Check existing workflows
for names and conventions. Use the project's installed `maniple` SDK.
The local plugin expects a built checkout linked at `node_modules/maniple`.
If tools are missing, check `codex mcp get maniple --json` at that root.
The plugin server is opt-in. Keep an existing manual registration intact.

## Define the tool

Adapt [the starter](assets/issue-key.ts) in a real `.ts` file directly under
`.agents/workflows/`. For edits, preserve the tool name and input contract
unless the requested change requires otherwise.

- Default-export one `workflow({ name, description, input, run })` per file.
  Import SDK functions and `z` from `"maniple"`. Use ESM, erasable TypeScript
  and explicit `.ts` extensions for local imports.
- Pick a unique name matching `^[A-Za-z0-9._-]{1,128}$`. Reserve
  `maniple_get_run` and `maniple_cancel_run`. Describe when to call the tool.
- Use a Zod object representable as JSON Schema. Defaults and transforms
  apply before `run`. Return JSON data. Throw an error for a failed run.
- Keep side effects inside `run`. Discovery imports every workflow at startup.
  Put shared helpers in a subdirectory. Reserve stdout for MCP.

## Compose the steps

Call another workflow with `await otherWorkflow(input)`. Keep branches,
bounded retries and parallelism in TypeScript.

- `await agent(prompt)` starts fresh. For a typed decision use
  `await agent({ prompt, output: z.strictObject({ approved: z.boolean() }) })`.
  Agent calls need an active Maniple run.
- For continuity, use `await using worker = await session()` inside an async
  handler. Await each `worker.run(prompt)` before starting the next turn.
  Use a separate `agent()` for an independent review.
- `await exec("npm", ["test"], { timeoutMs: 60_000 })` returns
  `{ exitCode, stdout, stderr }`. Pass arguments separately. Check
  `exitCode === 0` explicitly. A signal gives `null`.
- Set `timeoutMs` on the workflow to bound the whole run. For individual
  calls, pass `{ timeoutMs }` as the second argument to `agent` or
  `worker.run`. On `session` it only limits opening. Let `TimeoutError`
  and cancellation propagate unless handling a specific recovery case.

## Check the result

1. Run the project's type check and ensure it includes the workflow file.
   Hidden directories can be excluded. For the linked checkout, this
   standalone check uses Maniple's TypeScript compiler. Substitute the
   actual workflow path.

   ```sh
   node node_modules/maniple/node_modules/typescript/bin/tsc \
     --ignoreConfig --noEmit --target esnext --module nodenext --strict \
     --erasableSyntaxOnly --allowImportingTsExtensions .agents/workflows/issue-key.ts
   ```

2. In a trusted project, review imports before checking discovery. With the
   plugin layout, run `node node_modules/maniple/dist/mcp/stdio.js --codex-read-only < /dev/null`
   from the project root in a POSIX shell. This checks startup without
   calling workflow bodies. Read-only applies only to Codex threads.
3. Restart the server to refresh tools when existing runs can be discarded.
   Check the published name and schema. If execution is in scope, use a
   representative input and poll `maniple_get_run({ runId })` on the same
   server until terminal. Report any unverified steps or required restart.
