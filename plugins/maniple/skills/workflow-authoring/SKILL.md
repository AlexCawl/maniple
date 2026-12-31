---
name: workflow-authoring
description: Create, edit or debug a Maniple TypeScript workflow in .agents/workflows, including Zod inputs, agent calls, commands and MCP discovery. For an existing workflow invocation, use its MCP tool directly.
---

# Write a Maniple workflow

Work at the trusted project root opened in Codex. Check existing workflows
for names and conventions. The plugin includes the SDK and compiler.
Create only requested workflow sources. Leave project settings, dependencies
and any manual MCP registration intact. If tools are missing, check
`codex mcp get maniple --json` at that root. Respect disabled servers.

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

1. Replace `<skill-directory>` with the absolute directory containing this
   installed SKILL.md. Pass the actual workflow files to the bundled checker.
   It checks types and imported helpers without executing project code.

   ```sh
   node "<skill-directory>/../../dist/plugin/check.js" .agents/workflows/issue-key.ts
   ```

   The plugin resolves `"maniple"` internally. Editor completion requires
   separate project support. A manual server uses its own project SDK.

2. Review all imports before reconnecting. Discovery runs module code with
   host permissions. Agents use local Codex settings and may edit files
   even when the calling chat is read-only.
3. After creating or editing a workflow, tell the user to open a new Codex
   chat at the same root. The current chat keeps its original tools. Keep it
   open to finish or cancel existing runs. A new connection cannot look up
   their IDs and restarting the server discards them.
4. In the new chat check the published name and schema. If execution is in
   scope, use a representative input and poll `maniple_get_run({ runId })`
   on the same connection until terminal. Report any unverified steps.
