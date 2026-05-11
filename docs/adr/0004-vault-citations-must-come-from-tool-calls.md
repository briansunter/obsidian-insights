# Vault-note citations must come from tool calls; the prompt forbids invented paths

Insights of category `connection` and `reference` cite other notes in the vault by path and line range. The system prompts (`SYSTEM_PROMPT_FULL`, `SYSTEM_PROMPT_REVISE`) explicitly forbid inventing a path: a vault-note citation is only valid if it came from a tool result (`search_vault`, `read_note`, `list_backlinks`, `list_outgoing_links`, `get_note_metadata`, `find_notes_by_tag`, `list_recent_notes`) in the same turn.

This is the reason the `agent/tools/` surface exists at the size it does (eight tools). The trade-off is extra round-trips and prompt complexity in exchange for never surfacing a `[[wiki-link]]` to a note that doesn't exist. Hallucinated paths would be the fastest way to erode user trust in the plugin's output, so the cost is accepted.

Implication: any new category that cites vault-level content (e.g. backlinks, tags) must route through a tool — do not relax the rule by allowing the model to emit paths it didn't observe.
