import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const check = resolve(import.meta.dir, "../../scripts/check-release.mjs");
const bump = resolve(import.meta.dir, "../../version-bump.mjs");

async function fixture() {
	const cwd = await mkdtemp(resolve(tmpdir(), "insights-release-"));
	const files = {
		"package.json": { version: "0.1.5" },
		"manifest.json": {
			id: "writing-insights",
			version: "0.1.5",
			minAppVersion: "1.13.0",
			isDesktopOnly: true,
		},
		"versions.json": { "0.1.4": "1.13.0", "0.1.5": "1.13.0" },
	};
	for (const [file, value] of Object.entries(files)) {
		await Bun.write(resolve(cwd, file), JSON.stringify(value));
	}
	return cwd;
}

function run(cwd: string, command: string, ...args: string[]) {
	const env = { ...process.env };
	delete env.npm_package_version;
	return Bun.spawnSync(["node", command, ...args], { cwd, env });
}

test("checks the exact tag and rejects invalid metadata without repairing it", async () => {
	const cwd = await fixture();
	try {
		const metadata = resolve(cwd, "versions.json");
		expect(run(cwd, check, "--tag", "0.1.5").exitCode).toBe(0);
		expect(run(cwd, check, "--tag", "v0.1.5").exitCode).not.toBe(0);
		await Bun.write(metadata, '{"0.1.4":"1.13.0"}');
		const result = run(cwd, check);
		expect(result.exitCode).not.toBe(0);
		expect(result.stderr.toString()).toContain("versions.json must map 0.1.5 to 1.13.0");
		expect(await Bun.file(metadata).text()).toBe('{"0.1.4":"1.13.0"}');
		const manifest = resolve(cwd, "manifest.json");
		const desktopRelease = (await Bun.file(manifest).json()) as Record<string, unknown>;
		await Bun.write(manifest, JSON.stringify({ ...desktopRelease, isDesktopOnly: false }));
		expect(run(cwd, check).stderr.toString()).toContain("isDesktopOnly");
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
});

test("assigns a new release its own compatibility entry even when the minimum is unchanged", async () => {
	const cwd = await fixture();
	try {
		await Bun.write(resolve(cwd, "package.json"), '{"version":"0.1.6"}');
		expect(run(cwd, bump).exitCode).toBe(0);
		expect(await Bun.file(resolve(cwd, "versions.json")).json()).toEqual({
			"0.1.4": "1.13.0",
			"0.1.5": "1.13.0",
			"0.1.6": "1.13.0",
		});
		expect(run(cwd, check, "--tag", "0.1.6").exitCode).toBe(0);
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
});
