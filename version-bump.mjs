import { writeFileSync } from "node:fs";
import { readJson, requireManifestIdentity, requireVersion } from "./scripts/release-metadata.mjs";

const targetVersion = process.env.npm_package_version ?? readJson("package.json").version;
const manifest = readJson("manifest.json");
const versions = readJson("versions.json");
requireVersion(targetVersion, "Release version");
requireManifestIdentity(manifest);
const { minAppVersion } = manifest;
if (Object.hasOwn(versions, targetVersion) && versions[targetVersion] !== minAppVersion) {
	throw new Error(`versions.json already assigns a different minimum app version to ${targetVersion}`);
}
writeFileSync("manifest.json", JSON.stringify({ ...manifest, version: targetVersion }, null, "\t") + "\n");
writeFileSync("versions.json", JSON.stringify({ ...versions, [targetVersion]: minAppVersion }, null, "\t") + "\n");
