/**
 * Where pk's releases are published (spec 0028 AC-6). `install.sh`, the README, the docs site and the
 * Homebrew formula carry the same slug.
 */
export const PK_RELEASE_REPO = "pawanannepu/pk";

/**
 * True when `execPath` is a binary Homebrew manages (a `Cellar/pk/` folder, on macOS or Linux), so
 * Homebrew, not `pk update`, must replace it. Pure.
 */
export function isHomebrewInstall(execPath: string): boolean {
	return /[\\/]Cellar[\\/]pk[\\/]/.test(execPath);
}

/** The release asset for a platform and CPU, like `pk-darwin-arm64`, or undefined when pk has none. */
export function releaseAssetName(
	platform: string,
	arch: string,
): string | undefined {
	const os =
		platform === "darwin"
			? "darwin"
			: platform === "linux"
				? "linux"
				: undefined;
	const cpu = arch === "arm64" ? "arm64" : arch === "x64" ? "x64" : undefined;
	return os === undefined || cpu === undefined ? undefined : `pk-${os}-${cpu}`;
}
