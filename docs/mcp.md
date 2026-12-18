# Dreamora MCP server

Dreamora serves the official MCP TypeScript SDK v2 Streamable HTTP transport at `http://127.0.0.1:8787/api/mcp`. The official SDK handles discovery/initialization, protocol negotiation, request validation, notifications, and wire responses. A fresh `McpServer` is created per request, shared service clients remain stateless with respect to MCP callers, and the patched official Node adapter forwards Fastify's parsed body. Both the modern 2026-07-28 protocol and stateless legacy clients are tested; GET/DELETE session operations can return the SDK's 405 in legacy stateless mode. No deprecated SSE-only endpoint or handwritten JSON-RPC dispatcher remains.

## Tools

All tools advertise strict Zod input and output schemas. Successful calls provide both text `content` and schema-validated `structuredContent`. Invalid inputs, unavailable services, invalid plans and deadlines return MCP tool errors with `isError: true`. Invalid DAG validation returns structured diagnostics with `valid: false` and `isError: true` so the model can repair its input. Protocol-level errors are owned by the SDK.

| Tool | Input | Service behavior |
|---|---|---|
| `plan_workflow` | `intent`, optional `mode` (image/video), `style`, `policyConstraints` | Retrieves up to five matching prompt/run records, includes that context in the planner's input, builds a DAG, validates it and performs at most three scoped LLM repairs. Returns DAG, initial/final validity, attempts, error history and memory/catalog provenance. Does not run GPU jobs. |
| `validate_workflow` | `dag` | Runs the shared deterministic validator against live, explicit mock, or fallback snapshot definitions. Returns structure, class, required-input, literal/range/enum, slot/type, cycle and output-node diagnostics. |
| `list_available_nodes` | optional `query`, `limit` (1–100) | Queries the ComfyUI client's `/object_info` capabilities; returns actual required/optional inputs, output types and output-node markers with catalog provenance. |
| `search_prompt_memory` | `query`, optional `mode`, `limit` (1–50) | Queries persistent pgvector cosine + full-text RRF memory. Returns verified full workflows and reference specs, excludes invalid records, and reports unavailable configuration explicitly. See [memory setup](prompt-memory.md). |

Tool names intentionally replace the earlier `dreamora.*` custom-RPC surface. Existing web/REST generation endpoints remain unchanged. Textual style/policy constraints guide planning; they do not change the separate regeneration-policy database. Configure the optional LLM and HTTP/mock ComfyUI mode as described in [comfy-workflows.md](comfy-workflows.md). Without an LLM, template planning still validates and failures explain how to configure repair.

## Boot and protect the endpoint

```bash
npm install
npm run dev
```

For a GPU-free local smoke check, set `COMFYUI_MODE=mock` in `apps/api/.env`. For real node capabilities/execution use `COMFYUI_MODE=http`; mock outputs and snapshot fallback remain explicitly identified. HTTP discovery and LLM requests retain their individual deadlines.

Optional MCP-specific environment variables:

```dotenv
MCP_BEARER_TOKEN=replace-with-a-long-local-secret
MCP_ALLOWED_HOSTS=localhost,127.0.0.1,[::1]
MCP_ALLOWED_ORIGINS=localhost,127.0.0.1,[::1]
MCP_TOOL_TIMEOUT_MS=135000
```

If no token is configured, MCP does not require bearer authentication. Host and Origin checks remain enabled by default even when Fastify binds all interfaces. Allowed values follow the SDK's hostname-based rules (without ports); this is not an exact scheme/port origin allowlist. Missing Origin is accepted for native clients. To serve a remote hostname, explicitly include it in the host allowlist and configure its browser origin hostname if needed. A configured token is compared using a timing-safe comparison on every request. This is an operator-managed static bearer secret for a trusted single-user server, not an OAuth authorization server or multi-user identity system. Use TLS when connecting beyond loopback.

MCP POST requires `application/json`, and Fastify plus SDK/Node adapter enforce a 1 MiB body ceiling. Tool deadlines default to 135 seconds, allowing initial generation plus three repair calls; `MCP_TOOL_TIMEOUT_MS` must be 100–300000. Deadlines and client disconnect/cancellation propagate to catalog fetches and LLM generation/repair, and stop further repairs. Guards are scoped to MCP, not the unrelated REST routes. Their security posture has not been upgraded by enabling the MCP token.

## Cursor configuration and reproducible smoke check

The checked-in [sample config](../examples/mcp/cursor.json) is:

```json
{
  "mcpServers": {
    "dreamora": {
      "url": "http://127.0.0.1:8787/api/mcp"
    }
  }
}
```

Copy that object into your Cursor `mcp.json`. If bearer protection is enabled, add `"headers": {"Authorization": "Bearer YOUR_TOKEN"}` inside the `dreamora` entry; store your real secret in a private local config rather than committing it. The shape follows [Cursor's MCP configuration documentation](https://cursor.com/docs/mcp).

With the API running in mock mode, run this from the repository root:

```bash
npm run mcp:smoke -w apps/api
# Or point at another Cursor-format config:
npm run mcp:smoke -w apps/api -- --config /absolute/path/to/mcp.json
```

The script reads that exact configuration, connects through the official client using modern version negotiation, calls `listTools`, validates a valid and an invalid DAG, and invokes `plan_workflow`. For protected endpoints, either supply a private config's Authorization header or set `MCP_BEARER_TOKEN` in the smoke process environment. The default smoke DAG uses the pinned snapshot's mock inventory, so run this specific smoke in mock mode; the validator correctly rejects snapshot model names absent from a live installation.

The sample URL/config and script were verified against a running compiled Fastify API in a temporary data directory, not just an in-memory protocol transport. This verifies endpoint compatibility; it does not claim that Cursor's desktop UI was automated. The optional stdio entrypoint is not implemented; use the native Streamable HTTP endpoint.

## Automated verification and dependencies

```bash
npm test
npm run typecheck
npm run build
```

`apps/api/src/mcp.integration.spec.ts` uses the official client against a listening Fastify HTTP server. It covers both protocol eras, schema discovery, valid/invalid DAGs, injected retrieval with a local mocked LLM and mock ComfyUI (real PostgreSQL retrieval is tested separately in `memory.db.spec.ts`), repair metadata, parallel-client separation, token/Origin/Host/content-type/body-limit rejection, tool deadlines and official-client cancellation. The API route smoke test also connects to the actual Dreamora child process with the official client. No GPU or external LLM account is required.

Exact SDK versions and late-2026 advisory patch ranges are recorded in [mcp-security.md](mcp-security.md). The MCP packages and their HTTP adapter dependency were checked for known npm advisories; this does not make the entire application dependency tree vulnerability-free.
