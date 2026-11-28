# Insights

Insights is an Obsidian desktop plugin that generates live writing insights for the active Markdown note. It can suggest improvements, next ideas, counter-arguments, references, and connections to other notes in the vault.

## Features

- Sidebar view with generated insight cards for the active note.
- Incremental refreshes that re-anchor existing insights after edits instead of regenerating everything every time.
- Optional one-click fixes for concrete edits, with an undo-friendly editor replacement.
- Vault search tools for grounding connection and reference insights in existing notes.
- QMD semantic search when the local `qmd` binary is available, with an in-process lexical fallback.
- Provider support for Anthropic, OpenAI, Google, and OpenAI-compatible OpenRouter endpoints.

## Using the sidebar

Open a Markdown note and select the lightbulb in the ribbon. Configure your provider and API key under **Settings → Insights**, then select **Generate**. New installations use manual generation. To generate after edits, enable **Auto-run on edit** in settings.

Expand **Guidance and filters** to steer the next run or choose which categories to display. A card’s citation opens its source. **Apply** makes the suggested edit, and **Auto-fix** asks the provider to generate one. Use the editor’s **Undo** command to revert an applied fix.

## Privacy

The plugin sends data only when an insight run or auto-fix run is triggered. The active note text, default guidance, and any vault note slices fetched through tools may be sent to the LLM provider configured in settings. API keys are stored in this vault's plugin data.

No hidden telemetry is collected by this plugin. QMD search, when enabled, runs as a local process against the current vault.

## Requirements

- Obsidian desktop.
- Node.js 22.13 or newer and Bun for development.
- An API key for the selected LLM provider.
- Optional: the `qmd` CLI on `PATH` for semantic vault search.

## Development

Install dependencies:

```bash
bun install --frozen-lockfile
```

Run the development watcher:

```bash
bun run dev
```

Run type-checking, linting, and a production bundle:

```bash
npm run build
npm run lint
npm test
bun run test:bun
```

## Manual Installation

Build the plugin and copy these files into the vault plugin folder:

```text
<Vault>/.obsidian/plugins/obsidian-insights/
  main.js
  manifest.json
  styles.css
```

Reload Obsidian, then enable **Insights** under **Settings → Community plugins**.

## Release Notes

For a release, bump `version` in `manifest.json`, update `versions.json`, and create a GitHub release whose tag exactly matches the manifest version with no leading `v`. Attach `manifest.json`, `main.js`, and `styles.css` as release assets.
