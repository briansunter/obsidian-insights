import { readFileSync } from "node:fs";

const pluginId = "writing-insights";
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function readJson(path) {
	const value = JSON.parse(readFileSync(path, "utf8"));
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw new Error(`${path} must contain a JSON object`);
	}
	return value;
}

export function requireVersion(value, label) {
	if (typeof value !== "string" || !versionPattern.test(value)) {
		throw new Error(`${label} must be a release version in x.y.z format`);
	}
}

export function requireManifestIdentity(manifest) {
	if (manifest.id !== pluginId) {
		throw new Error(`manifest.json id must remain ${pluginId}`);
	}
	if (manifest.isDesktopOnly !== true) {
		throw new Error("manifest.json must declare isDesktopOnly while the plugin uses the desktop network adapter");
	}
	requireVersion(manifest.minAppVersion, "manifest.json minAppVersion");
}
