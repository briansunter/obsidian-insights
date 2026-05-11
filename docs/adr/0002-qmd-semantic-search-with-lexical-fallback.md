# Semantic search via external `qmd` CLI, with in-process lexical fallback (desktop-only)

The agent's `search_vault` tool prefers semantic results from the external [`qmd`](https://github.com/) CLI, spawned as a child process and queried over its protocol (`spawnQmd.ts`). When `qmd` is not on `PATH`, the tool falls back to a pure-JS lexical scan over the vault (`searchVaultLexical.ts`). The two paths are interchangeable from the agent's perspective — same tool name, same result shape.

The trade-off: semantic search quality (qmd) vs. zero-install simplicity (lexical). The fallback exists so the plugin still works without the external dep; the preferred path exists because lexical search is too weak for grounding connection / reference insights well.

A consequence is that the plugin is **desktop-only**: child-process spawning is not available on iOS/Android Obsidian. Mobile support would mean making the lexical fallback the only path or shipping a JS port of qmd. Recorded here so future maintainers don't try to "fix" the mobile gap without understanding it's load-bearing.
