# Insights

Get a second read on a draft while it is open in Obsidian. The sidebar can point to a sentence that needs evidence, suggest an edit you can apply, or connect the argument to another note in your vault.

https://github.com/user-attachments/assets/3493d414-275f-495c-9bd5-72fe86e220e4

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

Connect your provider under **Settings → Insights**, then write in a Markdown note. After a pause in typing, Insights reviews your changes and opens its sidebar when feedback is ready. Cards can challenge a claim, suggest another angle, or point to a relevant note. New installations have **Auto-run on edit** enabled. To turn automatic reviews off, open **Settings → Insights** and switch off **Auto-run on edit**, the first setting under **Automatic reviews**. Insights then sends nothing until you select **Generate** (or **Regenerate**) in the sidebar, run the **Regenerate for active note** command, or ask for a fix using **Auto-fix** or **Preview with guidance**. To stop for a while instead, select **Pause** in the sidebar or run the **Toggle pause** command. Existing installations keep their saved preference.

Select **Stop** to cancel the current review. **Pause** turns off future automatic reviews until you resume them. Expand **Guidance and filters** to steer the next run or choose which categories to display. The summary shows how many insights are hidden. **Show all** restores every category.

### Review a fix

Select a card’s citation to see the source. For a suggested replacement in the current draft, choose **Preview** to compare the text or **Apply** to make the edit immediately.

**Auto-fix** asks your provider to draft a replacement based on the latest text. Linked notes always use this option. To give instructions, select the arrow next to the fix and choose **Preview with guidance**. You can also press **Cmd+Enter** or **Ctrl+Enter** in the guidance box.

Auto-fixes, guided edits and deletions always open a preview. Check the file path, line numbers and highlighted changes, then select **Apply fix** or **Cancel**. If the target lines change before you apply, Insights stops the edit. Regenerate to review the latest text. Use the editor’s **Undo** command to revert an applied fix.

![Writing guidance and category filters above example feedback on the draft](./docs/writing-guidance.png)

## Privacy

The plugin sends data to the LLM provider configured in settings only during an insight run or an auto-fix. With **Auto-run on edit** enabled (the default for new installations), a pause in typing starts a run automatically. Switch it off under **Settings → Insights → Automatic reviews** to send only when you select **Generate**, run **Regenerate for active note**, or request a fix using **Auto-fix** or **Preview with guidance**.

A first or full review sends the active note's path, the cursor line, your guidance, enabled categories and per-category targets, and the note text up to **Max note characters per run** (default 24,000). For a longer draft it sends only the section around the cursor and the lines you edited since the last review, and the sidebar says so; very long lines are cut short, and the model is not given the rest of the draft through its tools. A follow-up review after edits sends the note's path, your guidance and enabled categories, the changed lines with three lines of context, plus each current insight's category, title, line range or linked note path, stale or drift flag, and the first 80 characters of the cited text.

While reviewing, the model can look at the draft, the notes it links to directly, and other notes open in the workspace. For those notes it can receive: paths; excerpts it asks to read, each cut to **Max related-note excerpt characters** (default 4,000); search snippets of up to three lines; up to three lines per note that link to another note; headings; tags; outgoing and incoming link lists (including names of unresolved links); word and line counts; and creation and modification times.

Frontmatter: only the `title`, `tags` and `aliases` properties are sent. Other property lines are replaced with "(frontmatter field not shared)" wherever note text is sent, are not searched, and notes linked only from those properties are not offered to the model. Turn on **Share full frontmatter** under **Data sent per run** to send every property.

An auto-fix sends the insight's title, text and suggested-fix description, any guidance you type for it, the cited lines, and up to four lines around them from the note being edited, under the same frontmatter rule. It does not run on lines that are unshared frontmatter. API keys are stored in this vault's plugin data.

Vault search runs inside Obsidian. The plugin collects no telemetry.

Provider accounts are separate. Your provider may charge for generation. When you configure a custom endpoint, requests and credentials are sent to that endpoint. Keep the vault’s plugin data private when sharing or syncing files.

## Requirements

- Obsidian desktop.
- Node.js 22.13 or newer and Bun for development.
- An API key for the selected LLM provider.
- Connections use the built-in keyword search across the draft, its directly linked Markdown notes, and other open Markdown notes. The vault search settings cap how many files and how large a file keyword search scans; close notes you don't want included.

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
