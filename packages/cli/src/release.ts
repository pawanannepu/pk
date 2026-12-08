/**
 * Where pk's releases are published (spec 0028 AC-6). A placeholder until the public repository
 * exists; `install.sh` and the README carry the same slug.
 */
export const PK_RELEASE_REPO = "OWNER/pk";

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
