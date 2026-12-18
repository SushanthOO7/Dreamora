# Dreamora MCP security/version review

Reviewed 2026-11-23 (America/Phoenix) against npm dist-tags and the [official SDK security advisories](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories). This is a dated review, not a guarantee against future advisories.

Exact dependency pins: `@modelcontextprotocol/server@2.4.0`, `@modelcontextprotocol/client@2.4.0` (test/smoke client), `@modelcontextprotocol/node@2.1.2`, `zod@4.6.7`. The lockfile resolves the adapter's `@hono/node-server` dependency to `2.1.11`; npm initially retained an older 1.x alternative, so that compatible transitive dependency was explicitly updated. This avoids [GHSA-rmxm-3fg6-px4f](https://github.com/advisories/GHSA-rmxm-3fg6-px4f), fixed in 2.1.3. Do not regenerate the lockfile by choosing the older compatible branch.

| Advisory | Package | Affected range | Patched version |
|---|---|---|---|
| [GHSA-6qxp-vccf-f47h](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-6qxp-vccf-f47h) | @modelcontextprotocol/client | >= 2.0.0, < 2.2.0 | 2.2.0 |
| [GHSA-rvq5-wwqv-78pq](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-rvq5-wwqv-78pq) | @modelcontextprotocol/server | >= 2.0.0, < 2.3.0 | 2.3.0 |
| [GHSA-jm63-cq47-j5jp](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-jm63-cq47-j5jp) | @modelcontextprotocol/server | >= 2.0.0, < 2.3.0 | 2.3.0 |
| [GHSA-6prh-2h8m-c8cw](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-6prh-2h8m-c8cw) | @modelcontextprotocol/client | >= 2.0.0, < 2.3.0 | 2.3.0 |
| [GHSA-46jr-4wx8-v453](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-46jr-4wx8-v453) | @modelcontextprotocol/server | >= 2.0.0, < 2.3.0 | 2.3.0 |
| [GHSA-f897-62hf-6gxq](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-f897-62hf-6gxq) | @modelcontextprotocol/server | >= 2.0.0, < 2.1.0 | 2.1.0 |
| [GHSA-f897-62hf-6gxq](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-f897-62hf-6gxq) | @modelcontextprotocol/node | >= 2.0.0, < 2.1.0 | 2.1.0 |

The older v1 SDK is not installed. The v1-only URI-template and rebinding advisories were also inspected. Server-instance isolation is implemented using the official per-request factory, not merely assumed from the patched package version. Requests are capped at 1 MiB; all tool root schemas are strict Zod objects; Host and Origin guards run before dispatch, and the optional static bearer token is verified on every request. No experimental task transport or SSE-only endpoint is exposed.

`npm audit --omit=dev` initially reported other findings in the existing application tree (Fastify/busboy/router/URI dependencies and Next.js/nanoid/PostCSS/sharp/source-map-js). Those framework-wide upgrades are outside this MCP migration. After the adapter transitive fix, the production-tree audit reports 9 findings (8 high, 1 critical), none in MCP, Hono/its Node adapter, or Zod. The repository as a whole is not vulnerability-free.

Official mounting reference: https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/fastify.md
Official handler lifecycle/security: https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/http.md
