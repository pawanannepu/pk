import { spawn } from "node:child_process";

/** One command to run (spec 0008). */
export interface CommandRequest {
	/** The shell binary, like `/bin/bash`. Run as `<shell> -c <command>`. */
	readonly shell: string;
	readonly command: string;
	readonly cwd: string;
	readonly env: Readonly<Record<string, string>>;
	readonly timeoutMs: number;
	/** Aborting kills the whole process group. */
	readonly signal: AbortSignal;
	/** Bytes kept from the start of the output. */
	readonly maxHeadBytes: number;
	/** Bytes kept from the end of the output. */
	readonly maxTailBytes: number;
	/** An argv run before `<shell> -c <command>`, such as a sandbox (spec 0031 AC-4). */
	readonly prefix?: readonly string[];
}

/** What a command came to. */
export interface CommandResult {
	/** stdout and stderr merged in arrival order, cut to head plus marker plus tail. */
	readonly output: string;
	/** Output bytes left out of `output`. */
	readonly cutBytes: number;
	readonly exitCode?: number;
	/** The signal that ended the process, like `SIGKILL`. */
	readonly signal?: string;
	readonly timedOut: boolean;
	readonly aborted: boolean;
}

/** Runs one command. Rejects only when the shell cannot start (with the Node error `code`). */
export type CommandRunner = (request: CommandRequest) => Promise<CommandResult>;

/** The bounded output collector: the first bytes, a rolling tail, and the total. */
export interface OutputBuffer {
	readonly head: readonly Uint8Array[];
	readonly headBytes: number;
	readonly tail: readonly Uint8Array[];
	readonly tailBytes: number;
	readonly total: number;
}

/** An empty collector. */
export const EMPTY_OUTPUT: OutputBuffer = {
	head: [],
	headBytes: 0,
	tail: [],
	tailBytes: 0,
	total: 0,
};

/**
 * Adds a chunk: it fills the head up to `maxHead`, then the tail keeps only the last `maxTail` bytes,
 * so memory stays bounded whatever the command prints (spec 0008 AC-4). Pure.
 */
export function appendOutput(
	buffer: OutputBuffer,
	chunk: Uint8Array,
	maxHead: number,
	maxTail: number,
): OutputBuffer {
	const room = Math.max(0, maxHead - buffer.headBytes);
	const toHead = chunk.subarray(0, room);
	const rest = chunk.subarray(toHead.length);
	let tail = buffer.tail;
	let tailBytes = buffer.tailBytes;
	if (rest.length > 0) {
		tail = [...tail, rest];
		tailBytes += rest.length;
		while (tailBytes > maxTail && tail.length > 0) {
			const first = tail[0] ?? new Uint8Array(0);
			const over = tailBytes - maxTail;
			if (first.length <= over) {
				tail = tail.slice(1);
				tailBytes -= first.length;
			} else {
				tail = [first.subarray(over), ...tail.slice(1)];
				tailBytes -= over;
			}
		}
	}
	return {
		head: toHead.length > 0 ? [...buffer.head, toHead] : buffer.head,
		headBytes: buffer.headBytes + toHead.length,
		tail,
		tailBytes,
		total: buffer.total + chunk.length,
	};
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
	const size = parts.reduce((n, p) => n + p.length, 0);
	const out = new Uint8Array(size);
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
}

/** The text of a collector: head, a cut marker when bytes were dropped, then tail. Pure. */
export function outputText(buffer: OutputBuffer): {
	text: string;
	cutBytes: number;
} {
	const decode = (parts: readonly Uint8Array[]) =>
		new TextDecoder("utf-8").decode(concat(parts));
	const cutBytes = buffer.total - buffer.headBytes - buffer.tailBytes;
	if (cutBytes <= 0) {
		return { text: decode([...buffer.head, ...buffer.tail]), cutBytes: 0 };
	}
	return {
		text: `${decode(buffer.head)}\n[... ${cutBytes} bytes of output cut ...]\n${decode(buffer.tail)}`,
		cutBytes,
	};
}

/** How long after SIGTERM a group that is still running gets SIGKILL. */
export const KILL_GRACE_MS = 2000;

/**
 * The real runner on `node:child_process`: the shell runs in its own process group with stdin
 * closed; a timeout or an abort sends the group SIGTERM, then SIGKILL after `KILL_GRACE_MS`.
 */
export function nodeCommandRunner(): CommandRunner {
	return (request) =>
		new Promise<CommandResult>((resolve, reject) => {
			let buffer = EMPTY_OUTPUT;
			let timedOut = false;
			let aborted = false;
			let killTimer: ReturnType<typeof setTimeout> | undefined;
			const argv = [
				...(request.prefix ?? []),
				request.shell,
				"-c",
				request.command,
			];
			const child = spawn(argv[0] ?? request.shell, argv.slice(1), {
				cwd: request.cwd,
				env: request.env,
				stdio: ["ignore", "pipe", "pipe"],
				detached: true,
			});
			const killGroup = (sig: NodeJS.Signals) => {
				if (child.pid === undefined) return;
				try {
					process.kill(-child.pid, sig);
				} catch {
					// already gone
				}
			};
			const stop = () => {
				killGroup("SIGTERM");
				killTimer ??= setTimeout(() => killGroup("SIGKILL"), KILL_GRACE_MS);
			};
			const onData = (chunk: Uint8Array) => {
				buffer = appendOutput(
					buffer,
					chunk,
					request.maxHeadBytes,
					request.maxTailBytes,
				);
			};
			child.stdout.on("data", onData);
			child.stderr.on("data", onData);
			const timer = setTimeout(() => {
				timedOut = true;
				stop();
			}, request.timeoutMs);
			const onAbort = () => {
				aborted = true;
				stop();
			};
			if (request.signal.aborted) onAbort();
			else request.signal.addEventListener("abort", onAbort, { once: true });
			const cleanup = () => {
				clearTimeout(timer);
				request.signal.removeEventListener("abort", onAbort);
			};
			child.on("error", (error) => {
				cleanup();
				if (killTimer !== undefined) clearTimeout(killTimer);
				reject(error);
			});
			child.on("close", (code, sig) => {
				cleanup();
				// Children of the shell may still hold the group; the kill timer finishes the job.
				if (!timedOut && !aborted && killTimer !== undefined)
					clearTimeout(killTimer);
				const { text, cutBytes } = outputText(buffer);
				resolve({
					output: text,
					cutBytes,
					...(code === null ? {} : { exitCode: code }),
					...(sig === null ? {} : { signal: sig }),
					timedOut,
					aborted,
				});
			});
		});
}
