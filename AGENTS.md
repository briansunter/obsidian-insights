Work in this checkout and verify the change locally: `bun run check:release && bun run build && bun run lint && bun run test && bun run test:bun`.
Release: bump `version` in package.json, run `bun run version` (updates manifest.json and versions.json), commit, then push an annotated tag equal to the version with no "v"; the Release workflow publishes main.js, manifest.json and styles.css.
