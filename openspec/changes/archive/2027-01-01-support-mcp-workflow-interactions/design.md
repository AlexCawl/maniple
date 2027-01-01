# Design

## Context

Maniple already validates typed workflows, runs them in a scoped runtime and
returns JSON through MCP. The plugin currently pins a session to a startup
catalog. A workflow may already have changed files when it asks for input.

## Goals / Non-Goals

Keep one typed tool per name and one execution per invocation across supported
clients. Preserve existing result, error, timeout and cleanup behavior. Exclude
MCP Tasks, polling tools, URL elicitation, durable recovery and client-specific
execution paths.

## Decisions

### Serve direct tools through one stdio entry point

Use the installed MCP TypeScript SDK's `serveStdio()` with the existing
`Server` factory in both launch modes. Keep explicit `tools/list` and
`tools/call` handlers. This keeps workflow input parsing, defaults and Zod
transforms inside the original deadline and applies them once. A fresh call
looks up the current workflow and starts `runtime.run()` once. Preserve the
current JSON conversion, tool errors and protocol error for unknown names.

### Scope interaction to the run

Expose two async functions from `"maniple"`. Carry their callbacks through the
existing run scope so nested workflows use the same caller.

- `progress({ progress, total?, message? })` resolves to `void`. Validate
  finite numbers and increasing progress per active token. Read
  `mcpReq._meta?.progressToken` explicitly, including zero, and use
  `mcpReq.notify()` for `notifications/progress`. Skip delivery without
  a token. If a retry keeps the same token, preserve its last progress
  value. [MCP progress](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/progress)
- `elicit({ message, requestedSchema })` takes a Zod object. Check form
  support and use `inputRequired.elicit()` for schema conversion. Reject
  unrepresentable forms. Use enum IDs for object choices. Read the action
  with `inputResponse()` and validate accepted content with the original
  schema. For an empty confirmation schema, accept an omitted content
  object as `{}`. Preserve `decline` and `cancel` as distinct answers.

### Keep the workflow alive across input rounds

On MCP 2026-07-28 the client SDK retries `tools/call` with a new request ID
and the answer. The server SDK invokes the handler again. Maniple resumes
the waiting TypeScript execution. [SDK input handling](https://ts.sdk.modelcontextprotocol.io/v2/servers/input-required.html)

1. Assign each form a fresh single-use question ID. Keep the pending promise
   on this connection. Serialize questions through validation of the previous
   answer. Other runs proceed independently.
2. Sign the ID with a connection-local key. Use `requestState.verify` to
   check the signature and the live question on this connection. The state
   stays valid for the lifetime of that question. Return
   `inputRequired({ inputRequests, requestState })` from the MCP handler.
   [MCP request state](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/mrtr)
3. Handle retries **before** catalog lookup. Check `mcpReq.requestState()`,
   caller identity when available, tool name, original JSON arguments and
   the question key in `mcpReq.inputResponses`. Consume the matching entry
   atomically. Reject invalid or repeated state without starting a run.
4. Bind the current request's signal and progress token before resolving the
   pending form. Return the next question or the original run's final result.
   Let the SDK's default legacy shim handle `elicitation/create` and re-enter
   the same handler on older connections.

### Cancel work and preserve the workflow deadline

Link each active request to the run's abort controller. Keep the link while
the SDK handles a legacy question. The legacy shim can fail without calling
the handler again. Use SDK middleware to stop the waiting run in that case
and to cancel the outstanding form if the workflow ends first.

Between modern requests there is no active request to cancel or report
progress on. Detach completed request listeners.
A form action of `cancel` returns to the workflow. MCP cancellation interrupts
the run and triggers the existing cleanup path.

Count time spent waiting against the workflow's original `timeoutMs`.
Maniple adds no separate timer for the form or its `requestState`. Without
a workflow deadline, a question can remain open indefinitely. On cancellation,
disconnect or workflow termination, release pending questions and reject
late answers.

### Forward one-time command decisions

Route Codex `item/commandExecution/requestApproval` by thread, turn, command
item and request ID through the same form path. Show the command, working
directory and supplied reason with `z.object({})`. Recheck that the request
is live before granting a one-time acceptance. Completion of that command
invalidates its pending approval. Decline on ambiguity or failure.
Keep file changes, extra permissions and policy changes denied. Direct
`exec()` retains its existing behavior.

### Publish a complete catalog

Resolve each directory within its own root. Check plugin trust before any
import at startup and on refresh. Loss of trust clears access to both sources.
Merge by declared name with project precedence. Use the invoking project's
working directory and the same bundled SDK for both sources.

Watch both directories and their local helpers. Watch the nearest existing
parent for missing directories. Coalesce edits and serialize reloads. On
macOS, allow the file event stream to start before scanning a new watch.
Use the module resolution hook to load a fresh version of the local ES
module graph on change, including helper imports. Keep the SDK shared.
Validate the entire replacement before switching the lookup map and tool
list together. Running calls retain their workflow references.
Report reload failures on stderr
and retain the last valid catalog while trusted.

Advertise `tools.listChanged: true`. After a visible definition change, call
`server.sendToolListChanged()` once. Let the SDK route notifications, including
`subscriptions/listen` with `toolsListChanged: true` on MCP 2026-07-28. [Tool list subscriptions](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/subscriptions)
A new `tools/list` always reads the published catalog.

## Risks / Trade-offs

- A client may cache its inventory or pool stdio processes. Verify delivery
  with the SDK client. Verify separately whether Codex refreshes an open chat.
- Reload evaluates trusted module code again. Keep side effects inside
  workflow bodies. Versioned module URLs can retain older modules in memory.
- Node caches CommonJS helpers by filename. Restart the server after edits
  to those helpers or to dependencies outside the watched directories.
- A restart loses pending questions. Client and legacy SDK request timeouts
  can still end a request independently of Maniple.

## Migration Plan

Move project files from `.agents/workflows/` to `.agents/maniple/`. Place
user-wide workflows in `~/.agents/maniple/`. Update examples, compiler
paths and the authoring skill. Finish active calls before reconnecting.
To roll back, restore the previous plugin and project directory.
