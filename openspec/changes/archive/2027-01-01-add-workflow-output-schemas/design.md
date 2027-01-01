# Design

## Context

`workflow()` owns input parsing and returns a callable. The low-level MCP
server invokes it through the runtime. Only `resultPayload()` converts
that return value into the object sent to clients.

## Goals / Non-Goals

Keep one validation path for all callers. Preserve existing agent schemas,
handler inference and the MCP response envelope.

## Decisions

- Add an optional Zod schema to the frozen metadata. With `output`, the
  awaited handler result must fit `z.input` and callers get `z.output`.
  Preserve the existing overload when omitted. Inferring a schema from
  TypeScript alone cannot provide a runtime check.
- Parse the resolved result asynchronously inside the callable's active
  scope. Check cancellation before and after parsing. Validating again
  in `tools/call` could repeat transforms and miss nested failures.
- During discovery, derive the [Zod output view](https://zod.dev/json-schema)
  of the public result. Publish objects directly. For arrays, scalars and
  null, convert a schema with one required `result` field so references
  resolve from the correct root. For optional scalars and arrays, describe
  an absent return as `null` in that field. Preserve the existing error envelope.
  [MCP tool results](https://modelcontextprotocol.io/specification/2026-07-28/server/tools)
- If conversion fails or the root mixes object and non-object shapes
  that cannot be mapped reliably, fail discovery with the workflow name.
  Authors can give those variants an explicit object envelope. Local
  TypeScript calls need no JSON Schema conversion.

## Risks / Trade-offs

- A default or transform can change the output type. Check the advertised
  schema against actual successful responses, including after reload.
- A server downgrade can silently remove validation. Remove reliance on
  parsed outputs before reverting the SDK.
