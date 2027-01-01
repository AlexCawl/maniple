---
name: workflow-authoring
description: Create, edit or debug a Maniple TypeScript workflow in .agents/maniple or ~/.agents/maniple, including Zod inputs, agent calls, commands and MCP discovery. For an existing workflow invocation, use its MCP tool directly.
---

# Write a Maniple workflow

Work at the trusted project root opened in Codex. Check existing workflows
for names and conventions. See the [SDK guide](references/sdk.md) or
read `maniple://docs/sdk` over MCP for complete examples. The plugin
includes the SDK and compiler.
Create only requested workflow sources. Leave project settings, dependencies
and any manual MCP registration intact. If tools are missing, check
`codex mcp get maniple --json` at that root. Respect disabled servers.
The plugin requires confirmed project trust for both locations.

## Define the tool

Adapt [the starter](assets/issue-key.ts) in a regular `.ts` file directly
under `.agents/maniple/` for this project or `~/.agents/maniple/` for a
user-wide workflow. Both run in the calling project's working directory.
Check both locations for the declared name. Project definitions override
user definitions. Duplicates within one directory fail validation.
Preserve the tool name and input contract unless a change is requested.

Connected MCP clients can read active project and user workflows at
`maniple://workflows/{name}/source` and optional documentation at
`maniple://workflows/{name}/docs` without invoking the tool. Keep secrets
out of both files. Use the declared name in URIs. If `code-review.ts`
declares `review`, its source is at `maniple://workflows/review/source`.
Only a regular sibling `code-review.md` supplies
`maniple://workflows/review/docs`. A project override hides both user files.

For migrations, move the requested files and helpers from the old
`.agents/workflows/` directory to `.agents/maniple/`. The server ignores
the old path. Review imports before writing files. Discovery runs module
code with host permissions at startup and on edits. Agents use local Codex
settings and may edit files even when the calling chat is read-only.

- Default-export one `workflow({ name, description, input, run })` per file.
  Import SDK functions and `z` from `"maniple"`. Use ESM, erasable TypeScript
  and explicit `.ts` extensions for local imports.
- Pick a unique name matching `^[A-Za-z0-9._-]{1,128}$`.
  Describe when to call the tool. A nonblank `title` may label it for display.
- Use optional boolean `annotations` to describe the entire workflow.
  `readOnlyHint` means no changes, `destructiveHint` warns of data loss,
  `idempotentHint` means repeating a call has no additional effects, and
  `openWorldHint` indicates access to an open environment such as the web.
  Omit unknown hints. Explicit `false` is preserved. These hints are advisory
  and leave permissions, approvals and retries unchanged.
- Use a Zod object representable as JSON Schema for `input`. Defaults and
  transforms apply before `run`. Return JSON data. Throw an error for a failed run.
- Add Zod `output` to validate the handler result and publish `outputSchema`.
  Callers receive the parsed value. MCP passes objects through and wraps
  arrays, scalars and null in a required `result` field. Give mixed object
  and non-object variants an explicit object envelope. End transforms with
  a representable output schema such as `.pipe(z.number())`.
- Keep side effects inside `run`.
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
- Report increasing values with `await progress({ progress: 1, total: 3 })`.
  Direct calls need a client token for progress notifications. MCP Tasks
  expose the latest status even without a token.
- For a confirmation use
  `await elicit({ message: "Proceed?", requestedSchema: z.object({}) })`.
  For choices, use a Zod object with enum IDs. Only `action: "accept"`
  supplies `content`. Handle `"decline"` and `"cancel"` explicitly. Waiting
  counts toward the workflow deadline. Clients without form support cause
  `elicit()` to reject.
- For a browser step, use `const { action } = await elicit({ message, url })`.
  Handle `action !== "accept"` before continuing. Acceptance only permits
  navigation. Verify completion with the service within the workflow deadline.
  Use HTTPS or loopback HTTP. Omit credentials, personal data and
  pre-authenticated links. Clients without URL support reject the call.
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
   It checks types and imported helpers without executing workflow code.
   Use `"$HOME/.agents/maniple/issue-key.ts"` for a user-wide starter.

   ```sh
   node "<skill-directory>/../../dist/plugin/check.js" .agents/maniple/issue-key.ts
   ```

   The plugin resolves `"maniple"` internally. Editor completion requires
   separate project support. A manual server uses its own SDK.

2. The server watches both directories and their helpers. Check the published
   name and schema. On a failed reload, check stderr and fix the source.
   A trusted project keeps its last valid catalog until the fix loads.
3. If the current chat still shows an old list, refresh the client's tools
   or tell the user to open a new Codex chat at the same trusted root.
   Let pending calls and tasks finish before reconnecting. Closing the
   server connection stops active work and discards task results.
   Leave the installation and client settings unchanged.
4. If execution is in scope, call the tool once with a representative input.
   The client receives the result directly or follows an MCP task by ID.
   Repeating the call starts a new run. Report any unverified steps.
