# ComfyUI hardening implementation plan

Goal: implement the user's six validation rules, three-repair cap, real snapshot/live metadata, explicit HTTP/mock adapters, and compatible Fastify responses.

Architecture: a pure shared validator consumes unknown DAGs and object_info. Backend planning uses existing templates as the offline initial DAG and an optional environment-configured OpenAI-compatible LLM for initial planning/targeted repairs. All submissions validate first; real HTTP failures never become fake successful renders. Explicit mock mode uses a simulated model inventory and returns an identified mock preview through the existing output route.

Decisions: three retries means initial validation plus at most three repair calls (four validations). Record final errors plus per-pass history. Repairs are node patches and cannot mutate nodes outside structured error scope. Live HTTP catalogs are authoritative; failed metadata fetch falls back to the snapshot for planning, with provenance surfaced. Runtime submission still fails cleanly if HTTP is unavailable. Existing recipe/settings fields remain additive to new DAG/repair fields. Use Vitest for new tests and run the existing node:test suite unchanged.

## Tasks

- [x] Write validator tests (structure, enums/ranges, all link checks, exact cycle path, terminal outputs, immutability), observe failure, implement shared module and fixture export.
- [x] Write repair-loop tests (initial-valid, attempt-two recovery, exhaustion at three, protected nodes, malformed/failed LLM), observe failure, implement planner service and environment-configured LLM adapter.
- [x] Write HTTP/mock adapter tests using a local HTTP server, observe failure, implement timeouts, structured errors, metadata provenance, strict submit validation, and mock history/preview.
- [x] Add API integration tests, observe failure, wire generation and existing planner endpoints with additive response metadata, document configuration, verify all tests/typecheck/build.

Review focus: prototype keys/malformed JSON, primitive widget links, cyclic disconnected graphs, changing valid nodes during repair, stale/missing model inventories, network hangs, zero artifacts, and compatibility with video dynamic enum metadata.

No automatic commits, deployment, MCP protocol work, or unrelated UI changes are part of this implementation.

## Verification and review record

Implemented and exercised the validator, bounded repair, LLM boundary, HTTP/mock clients, shared planner API/MCP composition, and runtime failure paths. Existing Node tests remain unchanged. Independent code review found structured remote-error metadata loss and media status/stream-timeout regressions; both were reproduced with failing tests and fixed. Added full Fastify-to-local-HTTP integration coverage, not just client tests. No real GPU inference or external LLM account was used; only configured local HTTP test doubles and explicit mock mode.

Full test/typecheck/build results are reported in the task completion message. Unrelated audit findings (persistence, auth, MCP transport conformance, reference conditioning) remain outside scope.
