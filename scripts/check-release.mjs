import { parseArgs } from "node:util";
import { readJson, requireManifestIdentity, requireVersion } from "./release-metadata.mjs";

try {
	const { values } = parseArgs({ options: { tag: { type: "string" } } });
	const manifest = readJson("manifest.json");
	const { version } = readJson("package.json");
	const versions = readJson("versions.json");

	requireManifestIdentity(manifest);
	requireVersion(version, "package.json version");
	if (manifest.version !== version) {
		throw new Error("package.json and manifest.json versions must match");
	}
	if (versions[version] !== manifest.minAppVersion) {
		throw new Error(`versions.json must map ${version} to ${manifest.minAppVersion}`);
	}
	if (values.tag !== undefined && values.tag !== version) {
		throw new Error(`Release tag must be exactly ${version}`);
	}
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
}
