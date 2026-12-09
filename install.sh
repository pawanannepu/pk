#!/bin/sh
# Installs pk (spec 0028 AC-3) on macOS, Linux and WSL:
#   curl -fsSL https://pawanannepu.github.io/pk/install.sh | bash
# Variables: PK_INSTALL_DIR (default ~/.local/bin), PK_VERSION (a tag like v0.1.0; default latest),
# PK_REPO (default pawanannepu/pk).
set -eu

REPO="${PK_REPO:-pawanannepu/pk}"
INSTALL_DIR="${PK_INSTALL_DIR:-$HOME/.local/bin}"
VERSION="${PK_VERSION:-}"

say() { printf '%s\n' "$*"; }
die() { printf 'pk install: %s\n' "$*" >&2; exit 1; }

detect_asset() {
	os=$(uname -s)
	cpu=$(uname -m)
	case "$os" in
	Darwin) os=darwin ;;
	Linux) os=linux ;;
	MINGW* | MSYS* | CYGWIN* | Windows*) die "Windows is not supported. pk runs on macOS and Linux." ;;
	*) die "unsupported system: $os. pk runs on macOS and Linux." ;;
	esac
	case "$cpu" in
	arm64 | aarch64) cpu=arm64 ;;
	x86_64 | amd64) cpu=x64 ;;
	*) die "unsupported CPU: $cpu. pk runs on arm64 and x64." ;;
	esac
	# An x64 shell under Rosetta on Apple silicon: use the native build.
	if [ "$os" = darwin ] && [ "$cpu" = x64 ]; then
		if [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then
			cpu=arm64
		fi
	fi
	if [ "$os" = linux ]; then
		if [ -f /etc/alpine-release ] || (ldd --version 2>&1 | grep -qi musl); then
			die "musl based Linux (such as Alpine) is not supported. pk needs glibc 2.35 or later."
		fi
	fi
	printf 'pk-%s-%s' "$os" "$cpu"
}

download() {
	if command -v curl >/dev/null 2>&1; then
		curl -fsSL --retry 3 -o "$2" "$1"
	elif command -v wget >/dev/null 2>&1; then
		wget -q -O "$2" "$1"
	else
		die "curl or wget is needed to download pk."
	fi
}

# The newest release tag (like v1.0.0), read from where /releases/latest redirects.
# Empty when the repository has no published release.
latest_tag() {
	url="https://github.com/$REPO/releases/latest"
	if command -v curl >/dev/null 2>&1; then
		final=$(curl -fsSLI --retry 3 -o /dev/null -w '%{url_effective}' "$url" 2>/dev/null || true)
	else
		final=$(wget -q -S --spider --max-redirect=5 "$url" 2>&1 | awk '/^  Location: / { loc = $2 } END { print loc }' | tr -d '\r')
	fi
	case "$final" in
	*/releases/tag/*) printf '%s' "${final##*/releases/tag/}" ;;
	*) printf '' ;;
	esac
}

sha256_of() {
	if command -v sha256sum >/dev/null 2>&1; then
		sha256sum "$1" | cut -d ' ' -f 1
	elif command -v shasum >/dev/null 2>&1; then
		shasum -a 256 "$1" | cut -d ' ' -f 1
	else
		die "sha256sum or shasum is needed to check the download."
	fi
}

main() {
	asset=$(detect_asset)
	if [ -z "$VERSION" ]; then
		VERSION=$(latest_tag)
		[ -n "$VERSION" ] || die "no published release found at https://github.com/$REPO/releases. Try again once a release is out."
	fi
	base="https://github.com/$REPO/releases/download/$VERSION"
	tmp=$(mktemp -d)
	trap 'rm -rf "$tmp"' EXIT INT TERM

	say "Downloading pk $VERSION ($asset) from github.com/$REPO..."
	download "$base/$asset" "$tmp/$asset" || die "release $VERSION has no $asset. See https://github.com/$REPO/releases/tag/$VERSION"
	download "$base/SHA256SUMS" "$tmp/SHA256SUMS" || die "could not download $base/SHA256SUMS"

	expected=$(awk -v name="$asset" '$2 == name || $2 == "*" name { print $1 }' "$tmp/SHA256SUMS")
	[ -n "$expected" ] || die "SHA256SUMS has no entry for $asset"
	actual=$(sha256_of "$tmp/$asset")
	[ "$expected" = "$actual" ] || die "checksum mismatch for $asset (expected $expected, got $actual). Nothing was installed."

	mkdir -p "$INSTALL_DIR"
	chmod 0755 "$tmp/$asset"
	mv "$tmp/$asset" "$INSTALL_DIR/pk"
	say "Installed pk to $INSTALL_DIR/pk"
	"$INSTALL_DIR/pk" --version 2>/dev/null || true

	case ":$PATH:" in
	*":$INSTALL_DIR:"*) ;;
	*)
		say ""
		say "$INSTALL_DIR is not on your PATH. Add this line to your shell profile:"
		say "  export PATH=\"$INSTALL_DIR:\$PATH\""
		;;
	esac
	say ""
	say "Next: run 'pk login' (or set a provider key such as ANTHROPIC_API_KEY), then 'pk' in a project."
}

main "$@"
