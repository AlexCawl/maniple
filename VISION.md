# Maniple

Maniple is an open-source project for running TypeScript workflows from AI
coding agents. Developers should be able to write a workflow once and invoke
it as a typed MCP tool from any supported agent.

For example, a developer asks for a bug fix. The workflow gives the issue to
an agent, runs the tests, and requests an independent review. It can return
feedback to the same agent and retry up to a limit. The agent invokes the
workflow once. Clients that declare MCP Tasks track the run by ID and
retrieve its result or error. Other clients receive it directly.

## Principles

- **Keep control flow in TypeScript.** Use functions, loops, and conditions
  to combine agent calls, shell commands, and other workflows.
- **Check data at boundaries.** Validate workflow inputs and structured
  agent responses at runtime.
- **Run locally.** Reuse the installed harness, its authentication, and
  project settings where supported. Workflows should run without a hosted
  Maniple service.
- **Isolate conversations.** Start agent calls with fresh history. Reuse
  a session explicitly when a task needs continuity.

Codex is the first target. The same workflow should eventually run unchanged
in Claude Code and Qwen Code.
