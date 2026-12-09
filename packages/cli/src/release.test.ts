import { expect, test } from "bun:test";
import {
	isHomebrewInstall,
	PK_RELEASE_REPO,
	releaseAssetName,
} from "./release.ts";

test("asset names for the four targets, and none for others", () => {
	expect(releaseAssetName("darwin", "arm64")).toBe("pk-darwin-arm64");
	expect(releaseAssetName("darwin", "x64")).toBe("pk-darwin-x64");
	expect(releaseAssetName("linux", "x64")).toBe("pk-linux-x64");
	expect(releaseAssetName("linux", "arm64")).toBe("pk-linux-arm64");
	expect(releaseAssetName("win32", "x64")).toBeUndefined();
	expect(releaseAssetName("linux", "ia32")).toBeUndefined();
});

test("the repository slug is owner/name", () => {
	expect(PK_RELEASE_REPO).toMatch(/^[^/\s]+\/[^/\s]+$/);
});

test("the slug is the public repository, not the placeholder", () => {
	expect(PK_RELEASE_REPO).toBe("pawanannepu/pk");
});

test("a Homebrew install is a binary under Cellar/pk/, on macOS or Linux", () => {
	expect(isHomebrewInstall("/opt/homebrew/Cellar/pk/1.0.0/bin/pk")).toBe(true);
	expect(isHomebrewInstall("/usr/local/Cellar/pk/1.0.0/bin/pk")).toBe(true);
	expect(
		isHomebrewInstall("/home/linuxbrew/.linuxbrew/Cellar/pk/1.0.0/bin/pk"),
	).toBe(true);
	expect(isHomebrewInstall("/Users/me/.local/bin/pk")).toBe(false);
	expect(isHomebrewInstall("/opt/homebrew/Cellar/pkg/1.0/bin/pk")).toBe(false);
});
