# Insights persist across runs; revisions are diff-driven, not full regenerations

The active set of insights for a note is stored (`InsightsStore`) and re-anchored against the note text after every edit. When the user edits, the runner sends the LLM a digest of existing insights plus a unified diff of changes via `SYSTEM_PROMPT_REVISE`, and the model responds with `drop` / `update` / `add` lists — not a fresh set. Insights are classified as *stale* (anchor text no longer exists), *drifted* (anchor text changed), or unchanged, and revisions act on those classifications.

The trade-off is more code (two prompts, anchor re-resolution, drift detection in `reanchor.ts`) in exchange for UX continuity (cards stick around between edits instead of flickering) and cheaper LLM calls on small edits (the model revises a few insights rather than regenerating all of them). The stateless alternative — regenerate from scratch every run — was rejected because anchor continuity is the core UX promise.
