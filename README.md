# Insights

Get a second read on a draft while it is open in Obsidian. The sidebar can point to a sentence that needs evidence, suggest an edit you can apply, or connect the argument to another note in your vault.

https://github.com/user-attachments/assets/2d98659d-72cc-40bb-97c0-f9b7f87458ba

![Insights beside a sample field note, with example feedback and a related note](./docs/screenshot.png)

*Example feedback shown in the desktop plugin.*

## Install

Requires Obsidian 1.13.0 or later on desktop.

Open **Settings → Community plugins → Browse**, search for **Insights**, then choose **Install** and **Enable**. [View the directory listing](https://community.obsidian.md/plugins/writing-insights).

For a manual installation:

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/briansunter/obsidian-insights/releases/latest).
2. Place all three files in `.obsidian/plugins/writing-insights/` inside your vault.
3. Reload Obsidian, open **Settings → Community plugins**, and enable **Insights**.

If you installed the development build under `obsidian-insights`, disable it first. To keep its settings, copy its `data.json` into the new `writing-insights` folder before enabling Insights.

## Using the sidebar

Connect your provider under **Settings → Insights**, then write in a Markdown note. After a pause in typing, Insights reviews your changes and opens its sidebar when feedback is ready. Cards can challenge a claim, suggest another angle, or point to a relevant note. New installations have **Auto-run on edit** enabled. You can pause it in the sidebar or change it in settings. Existing installations keep their saved preference.

Expand **Guidance and filters** to steer the next run or choose which categories to display. A card’s citation opens its source. **Apply** makes the suggested edit, and **Auto-fix** asks the provider to generate one. Use the editor’s **Undo** command to revert an applied fix.

![Writing guidance and category filters above example feedback on the draft](./docs/writing-guidance.png)

## Privacy

The plugin sends data only when an insight run or auto-fix run is triggered. The active note text, default guidance, and any vault note slices fetched through tools may be sent to the LLM provider configured in settings. API keys are stored in this vault's plugin data.

Vault search runs inside Obsidian. The plugin collects no telemetry.

Provider accounts are separate. Your provider may charge for generation. When you configure a custom endpoint, requests and credentials are sent to that endpoint. Keep the vault’s plugin data private when sharing or syncing files.

## Requirements

- Obsidian desktop.
- Node.js 22.13 or newer and Bun for development.
- An API key for the selected LLM provider.
- Connections use the built-in keyword search across the draft, its directly linked Markdown notes, and other open Markdown notes. Limit its scope in the vault search settings.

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

## License

[0BSD](./LICENSE)

Third-party license texts are included in the [bundled dependency notices](./THIRD-PARTY-NOTICES.txt).

Portions derived from the Obsidian plugin template are copyright (C) 2020–2025 by Dynalist Inc. and distributed under the same 0BSD license.
