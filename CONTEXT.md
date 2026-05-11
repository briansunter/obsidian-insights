# Obsidian Insights

An Obsidian sidebar that surfaces live, LLM-generated insights about the active note. The agent runs incrementally — insights persist across edits and are re-anchored or revised against the diff, not regenerated from scratch.

## Language

**Insight**:
A single piece of generated commentary attached to a span of the active note or to a related vault note.
_Avoid_: Suggestion, hint, comment, annotation.

**Category**:
The kind of insight. One of: `improvement`, `next-idea`, `connection`, `counter-argument`, `reference`, `custom`.
_Avoid_: Type, tag, label.

**Anchor**:
The `from`/`to` line range of the **active note** an **Insight** is attached to. Anchors are 1-indexed and re-resolved after every edit.
_Avoid_: Range, location, span (these are too generic).

**Source**:
Where an **Insight** points. Either `current-note` (with an **Anchor**) or `vault-note` (with a vault path + line range). Distinct from the **Insight**'s body — `Source` says "where", body says "what".
_Avoid_: Reference (overloaded with the `reference` **Category**).

**Fix**:
An optional concrete mechanical edit attached to an **Insight** — `{ from, to, newText }` — applied with one click. Present only for insights whose action is unambiguous (typos, awkward phrasing); omitted for observational or judgement-call insights.
_Avoid_: Action, edit, change.

**Active set**:
The persisted collection of **Insights** for the current note. Lives in the `InsightsStore` and is mutated across **Runs**.
_Avoid_: Cache, list.

**Run**:
One invocation of the agent. A run is either `full` (no existing **Insights**, regenerate) or `revise` (drop/update/add against the **Active set** given a diff).
_Avoid_: Request, query, call.

**Stale**:
Classification for an **Insight** whose **Anchor** text no longer exists in the note after an edit. Stale insights are always dropped or superseded.
_Avoid_: Broken, invalid.

**Drift**:
Classification for an **Insight** whose **Anchor** still exists but whose underlying text has changed enough that the body may be outdated. Drift may trigger an `update`; minor drift is left alone.
_Avoid_: Modified, changed.

**Vault tool**:
A tool exposed to the agent (`search_vault`, `read_note`, `list_backlinks`, `list_outgoing_links`, `get_note_metadata`, `find_notes_by_tag`, `list_recent_notes`) that returns grounded data from the vault. Citations to vault notes must come from a `Vault tool` call in the same turn.
_Avoid_: Function, API.

## Relationships

- A **Run** produces, updates, drops, or adds **Insights** in the **Active set**
- Each **Insight** has exactly one **Source** and at most one **Fix**
- A **Source** of kind `vault-note` is valid only if its path came from a **Vault tool** result in the same **Run**
- After an edit, every **Insight** is classified as fresh, **Drifted**, or **Stale** before the revise prompt is built

## Example dialogue

> **Dev:** "If the user types a single character, do we trigger a full **Run**?"
> **Domain expert:** "No — we trigger a `revise` **Run**. The **Active set** is non-empty, so we send the agent the diff plus a digest of existing **Insights**. The agent picks which ones to `drop`, `update`, or supersede with `add`."
>
> **Dev:** "What if a **Drifted** **Insight** has a **Fix**?"
> **Domain expert:** "Then the **Fix** is probably stale too. The revise prompt asks the agent to refresh the **Fix** or set it to null. We never re-apply a **Fix** automatically."

## Flagged ambiguities

- "Reference" is both a **Category** (insight type) and a colloquial word for citation. We use **Source** for the citation concept and reserve "reference" for the category.
- "Update" appears in two senses: the agent's `update` action (replace an **Insight**'s fields) and "the note was updated" (an edit happened). Disambiguate by context — usually `update` refers to the agent action.
