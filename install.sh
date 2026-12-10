#!/bin/sh
# Installs pk (spec 0028 AC-3) on macOS, Linux and WSL:
#   curl -fsSL https://pawanannepu.github.io/pk/install.sh | bash
# Variables: PK_INSTALL_DIR (default ~/.local/bin), PK_VERSION (a tag like v0.1.0; default latest),
# PK_REPO (default pawanannepu/pk), NO_COLOR (any value turns colors off).
# On a terminal it shows spinners and a live progress bar; otherwise (CI, logs) it prints plain lines.
set -eu

REPO="${PK_REPO:-pawanannepu/pk}"
INSTALL_DIR="${PK_INSTALL_DIR:-$HOME/.local/bin}"
VERSION="${PK_VERSION:-}"

TMP_DIR=""
DL_PID=""
DL_SECONDS=0
LINE_OPEN=0

# ---- terminal output ----------------------------------------------------------------------------

ESC=$(printf '\033')
if [ -t 2 ] && [ "${TERM:-}" != dumb ]; then TTY=1; else TTY=0; fi
case "${LC_ALL:-${LC_CTYPE:-${LANG:-}}}" in
*UTF-8* | *utf-8* | *UTF8* | *utf8*) UTF=1 ;;
*) UTF=0 ;;
esac
if [ "$TTY" = 1 ] && [ -z "${NO_COLOR:-}" ]; then
	BOLD="${ESC}[1m" DIM="${ESC}[2m" RED="${ESC}[31m" GREEN="${ESC}[32m"
	YELLOW="${ESC}[33m" CYAN="${ESC}[36m" RESET="${ESC}[0m"
else
	BOLD="" DIM="" RED="" GREEN="" YELLOW="" CYAN="" RESET=""
fi
if [ "$UTF" = 1 ]; then
	OK="✓" FAIL="✗" WARN="!" ARROW="→" FULL="━" EMPTY="─"
else
	OK="+" FAIL="x" WARN="!" ARROW="->" FULL="#" EMPTY="-"
fi

# Erases the spinner or progress line, if one is showing.
clear_line() {
	if [ "$LINE_OPEN" = 1 ]; then
		printf '\r%s[K' "$ESC" >&2
		LINE_OPEN=0
	fi
}

say() { printf '%s\n' "$*" >&2; }

# One finished step: "  ✓ Label       detail".
step() {
	clear_line
	printf '  %s%s%s %s%-12s%s %s\n' "$GREEN" "$OK" "$RESET" "$BOLD" "$1" "$RESET" "$2" >&2
}

die() {
	if [ "$TTY" = 1 ]; then printf '\r%s[K' "$ESC" >&2; fi
	printf '  %s%s pk install:%s %s\n' "$RED" "$FAIL" "$RESET" "$*" >&2
	exit 1
}

pause() { sleep 0.1 2>/dev/null || sleep 1; }
now() { date +%s 2>/dev/null || echo 0; }

repeat() {
	rp_n=$2
	while [ "$rp_n" -gt 0 ]; do
		printf '%s' "$1"
		rp_n=$((rp_n - 1))
	done
}

spin_frame() {
	if [ "$UTF" = 1 ]; then
		case $(($1 % 10)) in
		0) printf '⠋' ;; 1) printf '⠙' ;; 2) printf '⠹' ;; 3) printf '⠸' ;; 4) printf '⠼' ;;
		5) printf '⠴' ;; 6) printf '⠦' ;; 7) printf '⠧' ;; 8) printf '⠇' ;; *) printf '⠏' ;;
		esac
	else
		case $(($1 % 4)) in
		0) printf '|' ;; 1) printf '/' ;; 2) printf '-' ;; *) printf '\\' ;;
		esac
	fi
}

# 104218850 -> "99.3 MB"
fmt_size() {
	if [ "$1" -ge 1048576 ]; then
		fs_t=$(($1 * 10 / 1048576))
		printf '%d.%d MB' $((fs_t / 10)) $((fs_t % 10))
	elif [ "$1" -ge 1024 ]; then
		printf '%d KB' $(($1 / 1024))
	else
		printf '%d B' "$1"
	fi
}

# 75 -> "1m15s"
fmt_time() {
	if [ "$1" -ge 60 ]; then printf '%dm%02ds' $(($1 / 60)) $(($1 % 60)); else printf '%ds' "$1"; fi
}

# /Users/me/.local/bin -> ~/.local/bin
tilde() {
	case "$1" in
	"$HOME"/*) printf '~%s' "${1#"$HOME"}" ;;
	*) printf '%s' "$1" ;;
	esac
}

file_size() {
	if [ -f "$1" ]; then wc -c <"$1" | tr -d ' '; else echo 0; fi
}

term_cols() {
	tc=$(tput cols 2>/dev/null || echo 80)
	case "$tc" in '' | *[!0-9]*) tc=80 ;; esac
	printf '%s' "$tc"
}

# Runs a command in the background behind a spinner and message; prints the command's stdout.
with_spinner() {
	ws_msg=$1
	shift
	if [ "$TTY" != 1 ]; then
		"$@"
		return
	fi
	"$@" >"$TMP_DIR/spin.out" &
	ws_pid=$!
	ws_i=0
	while kill -0 "$ws_pid" 2>/dev/null; do
		printf '\r  %s%s%s %s%s[K' "$CYAN" "$(spin_frame "$ws_i")" "$RESET" "$ws_msg" "$ESC" >&2
		LINE_OPEN=1
		ws_i=$((ws_i + 1))
		pause
	done
	ws_status=0
	wait "$ws_pid" || ws_status=$?
	clear_line
	cat "$TMP_DIR/spin.out"
	return "$ws_status"
}

# The progress line: "  ⠋ ━━━━━━━━━━──────  45%  44.7 MB / 99.3 MB  12.1 MB/s  ETA 4s".
# Arguments: bytes done, total bytes (0 when unknown), bytes per second (0 when unknown), frame.
render_progress() {
	rp_done=$1 rp_total=$2 rp_rate=$3 rp_i=$4
	rp_speed=""
	if [ "$rp_rate" -gt 0 ]; then rp_speed="  $(fmt_size "$rp_rate")/s"; fi
	rp_frame="$CYAN$(spin_frame "$rp_i")$RESET"
	if [ "$rp_done" -le 0 ]; then
		printf '\r  %s Connecting to the download server...%s[K' "$rp_frame" "$ESC" >&2
	elif [ "$rp_total" -gt 0 ]; then
		if [ "$rp_done" -gt "$rp_total" ]; then rp_done=$rp_total; fi
		rp_width=$(($(term_cols) - 52))
		if [ "$rp_width" -gt 30 ]; then rp_width=30; fi
		if [ "$rp_width" -lt 10 ]; then rp_width=10; fi
		rp_fill=$((rp_done * rp_width / rp_total))
		rp_bar="$CYAN$(repeat "$FULL" "$rp_fill")$RESET$DIM$(repeat "$EMPTY" $((rp_width - rp_fill)))$RESET"
		rp_eta=""
		if [ "$rp_rate" -gt 0 ]; then rp_eta="  ETA $(fmt_time $(((rp_total - rp_done) / rp_rate)))"; fi
		printf '\r  %s %s %3d%%  %s / %s%s%s%s[K' "$rp_frame" "$rp_bar" $((rp_done * 100 / rp_total)) \
			"$(fmt_size "$rp_done")" "$(fmt_size "$rp_total")" "$rp_speed" "$DIM$rp_eta$RESET" "$ESC" >&2
	else
		printf '\r  %s Downloading  %s%s%s[K' "$rp_frame" "$(fmt_size "$rp_done")" "$rp_speed" "$ESC" >&2
	fi
	LINE_OPEN=1
}

# The size of the file being downloaded, read from the response headers once they arrive (0 until then).
content_length() {
	awk 'tolower($1) == "content-length:" { n = $2 + 0 } END { print n + 0 }' "$1" 2>/dev/null || echo 0
}

# ---- download and checks ------------------------------------------------------------------------

# GitHub's download host answers on several addresses, and one that is unreachable from the user's
# network would otherwise cost the full TCP timeout (75s on macOS) before the next one is tried.
# With a connect timeout, curl and wget give up on a dead address in seconds and move to the next.
CURL_OPTS="--connect-timeout 10 --retry 3 --retry-delay 1"
WGET_OPTS="--connect-timeout=5 --tries=3"

download() {
	if command -v curl >/dev/null 2>&1; then
		# shellcheck disable=SC2086
		curl -fsL $CURL_OPTS -o "$2" "$1"
	elif command -v wget >/dev/null 2>&1; then
		# shellcheck disable=SC2086
		wget -q $WGET_OPTS -O "$2" "$1"
	else
		die "curl or wget is needed to download pk."
	fi
}

# Downloads $1 to $2, drawing a live progress bar on a terminal. Sets DL_SECONDS (on a terminal,
# counted from the first byte).
download_with_progress() {
	dp_start=$(now)
	if [ "$TTY" != 1 ]; then
		dp_status=0
		download "$1" "$2" || dp_status=$?
		DL_SECONDS=$(($(now) - dp_start))
		return "$dp_status"
	fi
	dp_headers="$TMP_DIR/headers"
	: >"$dp_headers"
	if command -v curl >/dev/null 2>&1; then
		# shellcheck disable=SC2086
		curl -fsL $CURL_OPTS -D "$dp_headers" -o "$2" "$1" &
	elif command -v wget >/dev/null 2>&1; then
		# shellcheck disable=SC2086
		wget -S $WGET_OPTS --progress=dot:giga -O "$2" "$1" 2>"$dp_headers" &
	else
		die "curl or wget is needed to download pk."
	fi
	DL_PID=$!
	dp_total=0
	dp_i=0
	dp_rate=0
	dp_win_t=0
	dp_win_b=0
	dp_first=0
	while kill -0 "$DL_PID" 2>/dev/null; do
		if [ "$dp_total" -le 0 ]; then dp_total=$(content_length "$dp_headers"); fi
		dp_done=$(file_size "$2")
		dp_now=$(now)
		# The speed shown is over the last couple of seconds, counted from the first byte.
		if [ "$dp_done" -gt 0 ] && [ "$dp_win_t" -eq 0 ]; then
			dp_first=$dp_now
			dp_win_t=$dp_now
			dp_win_b=$dp_done
		elif [ "$dp_win_t" -gt 0 ] && [ $((dp_now - dp_win_t)) -ge 2 ]; then
			dp_rate=$(((dp_done - dp_win_b) / (dp_now - dp_win_t)))
			dp_win_t=$dp_now
			dp_win_b=$dp_done
		fi
		render_progress "$dp_done" "$dp_total" "$dp_rate" "$dp_i"
		dp_i=$((dp_i + 1))
		pause
	done
	dp_status=0
	wait "$DL_PID" || dp_status=$?
	DL_PID=""
	# Timed from the first byte, so a slow connection to the server does not skew the speed.
	if [ "$dp_first" -gt 0 ]; then dp_start=$dp_first; fi
	DL_SECONDS=$(($(now) - dp_start))
	clear_line
	return "$dp_status"
}

detect_asset() {
	os=$(uname -s)
	cpu=$(uname -m)
	case "$os" in
	Darwin) os=darwin ;;
	Linux) os=linux ;;
	MINGW* | MSYS* | CYGWIN* | Windows*) die "Windows is not supported. pk runs on macOS and Linux (and Windows through WSL 2)." ;;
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
		# WSL 1 reports a kernel release with a capital "Microsoft" (WSL 2: "microsoft-standard-WSL2").
		case "$(kernel_release)" in
		*Microsoft*)
			die "pk needs WSL 2, and this is WSL 1. In PowerShell, run: wsl --set-version ${WSL_DISTRO_NAME:-Ubuntu} 2
    then open ${WSL_DISTRO_NAME:-Ubuntu} again and rerun this command."
			;;
		esac
		check_glibc
	fi
	printf 'pk-%s-%s' "$os" "$cpu"
}

kernel_release() {
	cat /proc/sys/kernel/osrelease 2>/dev/null || uname -r
}

is_wsl() {
	case "$(kernel_release)" in
	*microsoft* | *Microsoft*) return 0 ;;
	esac
	[ -n "${WSL_DISTRO_NAME:-}" ]
}

# pk's Linux builds need glibc 2.35 or later (Ubuntu 22.04, Debian 12, Fedora 36 and newer).
check_glibc() {
	cg_v=$(getconf GNU_LIBC_VERSION 2>/dev/null | awk '{ print $2 }')
	[ -n "$cg_v" ] || cg_v=$(ldd --version 2>/dev/null | awk 'NR == 1 { print $NF }')
	cg_major=${cg_v%%.*}
	cg_minor=${cg_v#*.}
	cg_minor=${cg_minor%%.*}
	case "$cg_major$cg_minor" in '' | *[!0-9]*) return 0 ;; esac
	if [ "$cg_major" -lt 2 ] || { [ "$cg_major" -eq 2 ] && [ "$cg_minor" -lt 35 ]; }; then
		if is_wsl; then
			die "pk needs glibc 2.35 or later (Ubuntu 22.04 or newer), and this system has $cg_v.
    Upgrade with: sudo do-release-upgrade
    or, in PowerShell, install a newer Ubuntu: wsl --install -d Ubuntu-24.04"
		fi
		die "pk needs glibc 2.35 or later (such as Ubuntu 22.04, Debian 12 or Fedora 36), and this system has $cg_v."
	fi
}

describe_asset() {
	case "$1" in
	pk-darwin-arm64) printf 'macOS, Apple silicon' ;;
	pk-darwin-x64) printf 'macOS, Intel' ;;
	pk-linux-arm64) if is_wsl; then printf 'Windows (WSL 2), arm64'; else printf 'Linux, arm64'; fi ;;
	pk-linux-x64) if is_wsl; then printf 'Windows (WSL 2), x86_64'; else printf 'Linux, x86_64'; fi ;;
	*) printf '%s' "$1" ;;
	esac
}

# The newest release tag (like v1.0.0), read from where /releases/latest redirects.
# Empty when the repository has no published release.
latest_tag() {
	url="https://github.com/$REPO/releases/latest"
	if command -v curl >/dev/null 2>&1; then
		# shellcheck disable=SC2086
		final=$(curl -fsSLI $CURL_OPTS -o /dev/null -w '%{url_effective}' "$url" 2>/dev/null || true)
	else
		# shellcheck disable=SC2086
		final=$(wget -q -S $WGET_OPTS --spider --max-redirect=5 "$url" 2>&1 | awk '/^  Location: / { loc = $2 } END { print loc }' | tr -d '\r')
	fi
	case "$final" in
	*/releases/tag/*) printf '%s' "${final##*/releases/tag/}" ;;
	*) printf '' ;;
	esac
}

# Whether tar here can unpack a .tar.xz (bsdtar, as on macOS, always can; GNU tar needs xz).
can_unpack_xz() {
	command -v tar >/dev/null 2>&1 || return 1
	if tar --version 2>/dev/null | grep -qi bsdtar; then return 0; fi
	command -v xz >/dev/null 2>&1
}

# The checksum SHA256SUMS lists for a file name, or nothing.
sum_for() {
	awk -v name="$1" '$2 == name || $2 == "*" name { print $1 }' "$TMP_DIR/SHA256SUMS"
}

# The smallest download for this machine: .tar.xz (about a quarter of the binary's size), then
# .tar.gz (under half), then the bare binary, which every release has.
pick_download() {
	if [ -n "$(sum_for "$1.tar.xz")" ] && can_unpack_xz; then
		printf '%s' "$1.tar.xz"
	elif [ -n "$(sum_for "$1.tar.gz")" ] && command -v tar >/dev/null 2>&1; then
		printf '%s' "$1.tar.gz"
	else
		printf '%s' "$1"
	fi
}

# Unpacks the pk binary from archive $1 into folder $2.
unpack() {
	case "$1" in
	*.tar.xz) tar -xJf "$1" -C "$2" pk ;;
	*.tar.gz) tar -xzf "$1" -C "$2" pk ;;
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

# Whether one of the shell's startup files already puts INSTALL_DIR on PATH. Stock Ubuntu (and so
# WSL) adds ~/.local/bin in ~/.profile whenever that folder exists, which a new terminal picks up.
profile_has_dir() {
	case "$INSTALL_DIR" in
	"$HOME/.local/bin") pd_pattern='\.local/bin' ;;
	*) pd_pattern=$(printf '%s' "$INSTALL_DIR" | sed 's/[][\.*^$]/\\&/g') ;;
	esac
	for pd_file in "$@"; do
		if [ -f "$pd_file" ] && grep -q "$pd_pattern" "$pd_file" 2>/dev/null; then return 0; fi
	done
	return 1
}

# Tells the user how to get INSTALL_DIR on PATH: a new terminal when the profile already handles it,
# otherwise the line to add and the profile it belongs in.
path_hint() {
	ph_line="export PATH=\"$INSTALL_DIR:\$PATH\""
	case "$(basename "${SHELL:-sh}")" in
	zsh) ph_rc="$HOME/.zshrc" ph_reads="$HOME/.zshrc $HOME/.zprofile $HOME/.zshenv" ;;
	bash)
		if [ -f "$HOME/.bash_profile" ]; then ph_login="$HOME/.bash_profile"; else ph_login="$HOME/.profile"; fi
		if [ "$(uname -s)" = Darwin ]; then ph_rc="$HOME/.bash_profile"; else ph_rc="$HOME/.bashrc"; fi
		ph_reads="$HOME/.bashrc $ph_login"
		;;
	fish)
		ph_rc="$HOME/.config/fish/config.fish" ph_reads="$ph_rc"
		ph_line="fish_add_path $INSTALL_DIR"
		;;
	*) ph_rc="$HOME/.profile" ph_reads="$HOME/.profile" ;;
	esac
	say ""
	# shellcheck disable=SC2086
	if profile_has_dir $ph_reads; then
		printf '  %s%s%s Open a new terminal to use pk %s(your shell profile already adds %s to PATH)%s,\n' \
			"$YELLOW" "$WARN" "$RESET" "$DIM" "$(tilde "$INSTALL_DIR")" "$RESET" >&2
		say "    or run this to use it in this one:"
		printf '      %s%s%s\n' "$CYAN" "$ph_line" "$RESET" >&2
	else
		printf '  %s%s%s %s is not on your PATH yet. Add it with:\n' "$YELLOW" "$WARN" "$RESET" "$(tilde "$INSTALL_DIR")" >&2
		printf "      %secho '%s' >> %s%s\n" "$CYAN" "$ph_line" "$(tilde "$ph_rc")" "$RESET" >&2
		say "    then open a new terminal."
	fi
}

# ---- main ---------------------------------------------------------------------------------------

cleanup() {
	if [ -n "$DL_PID" ]; then kill "$DL_PID" 2>/dev/null || true; fi
	if [ "$TTY" = 1 ]; then printf '%s[?25h' "$ESC" >&2; fi
	if [ -n "$TMP_DIR" ]; then rm -rf "$TMP_DIR"; fi
}

interrupted() {
	clear_line
	cleanup
	trap - EXIT
	say ""
	say "  Install cancelled. Nothing was changed."
	exit 130
}

main() {
	TMP_DIR=$(mktemp -d)
	trap cleanup EXIT
	trap interrupted INT TERM
	if [ "$TTY" = 1 ]; then printf '%s[?25l' "$ESC" >&2; fi

	say ""
	say "  ${BOLD}pk${RESET} installer  ${DIM}github.com/$REPO${RESET}"
	say ""

	asset=$(detect_asset)
	step "System" "$(describe_asset "$asset") ${DIM}($asset)${RESET}"

	if [ -z "$VERSION" ]; then
		VERSION=$(with_spinner "Finding the latest release..." latest_tag)
		[ -n "$VERSION" ] || die "no published release found at https://github.com/$REPO/releases. Try again once a release is out."
		step "Version" "$VERSION ${DIM}(latest)${RESET}"
	else
		step "Version" "$VERSION"
	fi
	base="https://github.com/$REPO/releases/download/$VERSION"

	previous=""
	if [ -x "$INSTALL_DIR/pk" ]; then
		previous=$("$INSTALL_DIR/pk" --version 2>/dev/null | head -n 1 || true)
	fi

	with_spinner "Fetching checksums..." download "$base/SHA256SUMS" "$TMP_DIR/SHA256SUMS" ||
		die "could not download SHA256SUMS for $VERSION. See https://github.com/$REPO/releases/tag/$VERSION"
	file=$(pick_download "$asset")
	expected=$(sum_for "$file")
	[ -n "$expected" ] || die "release $VERSION has no $asset. See https://github.com/$REPO/releases/tag/$VERSION"

	if [ "$TTY" != 1 ]; then say "  Downloading $file..."; fi
	download_with_progress "$base/$file" "$TMP_DIR/$file" ||
		die "the download of $file failed. Check your connection and run the command again."
	size=$(file_size "$TMP_DIR/$file")
	detail="$(fmt_size "$size") in $(fmt_time "$DL_SECONDS")"
	if [ "$DL_SECONDS" -gt 0 ]; then detail="$detail ${DIM}($(fmt_size $((size / DL_SECONDS)))/s)${RESET}"; fi
	step "Downloaded" "$detail"

	actual=$(with_spinner "Verifying checksum..." sha256_of "$TMP_DIR/$file")
	[ "$expected" = "$actual" ] || die "checksum mismatch for $file (expected $expected, got $actual). Nothing was installed."
	step "Verified" "SHA-256 matches the release"

	binary="$TMP_DIR/$file"
	if [ "$file" != "$asset" ]; then
		mkdir "$TMP_DIR/unpacked"
		with_spinner "Unpacking..." unpack "$TMP_DIR/$file" "$TMP_DIR/unpacked" ||
			die "could not unpack $file. Nothing was installed."
		binary="$TMP_DIR/unpacked/pk"
		[ -f "$binary" ] || die "$file has no pk binary inside. Nothing was installed."
	fi

	mkdir -p "$INSTALL_DIR" || die "could not create $INSTALL_DIR. Set PK_INSTALL_DIR to a folder you can write to."
	chmod 0755 "$binary"
	mv "$binary" "$INSTALL_DIR/pk" || die "could not write $INSTALL_DIR/pk. Set PK_INSTALL_DIR to a folder you can write to."
	current=$("$INSTALL_DIR/pk" --version 2>/dev/null | head -n 1 || true)
	where=$(tilde "$INSTALL_DIR/pk")
	if [ -n "$previous" ] && [ -n "$current" ] && [ "$previous" != "$current" ]; then
		step "Updated" "$where ${DIM}($previous $ARROW $current)${RESET}"
	elif [ -n "$previous" ]; then
		step "Reinstalled" "$where ${DIM}(${current:-$VERSION})${RESET}"
	else
		step "Installed" "$where ${DIM}(${current:-$VERSION})${RESET}"
	fi

	if [ -z "$current" ]; then
		say ""
		printf '  %s%s%s pk was installed but did not start. Run %s%s --version%s to see why.\n' \
			"$YELLOW" "$WARN" "$RESET" "$CYAN" "$where" "$RESET" >&2
	fi

	case ":$PATH:" in
	*":$INSTALL_DIR:"*) ;;
	*) path_hint ;;
	esac

	say ""
	say "  ${GREEN}${BOLD}pk is ready.${RESET} Next:"
	say "    ${CYAN}pk login${RESET}   connect a model provider ${DIM}(or set a key such as ANTHROPIC_API_KEY)${RESET}"
	say "    ${CYAN}pk${RESET}         start pk inside any project folder"
	say ""
}

main "$@"
