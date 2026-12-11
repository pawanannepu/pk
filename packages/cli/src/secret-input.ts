import { spawnSync } from "node:child_process";
import type { ToolRun } from "./keychain.ts";

/**
 * Reads a secret from stdin (spec 0017 AC-4). On a terminal: raw mode, nothing echoed, Enter ends it,
 * Ctrl+C or Ctrl+D cancels (`undefined`), Backspace deletes. When piped: all of stdin, trimmed.
 */
export async function readSecret(
	prompt: string,
	write: (text: string) => void,
): Promise<string | undefined> {
	const stdin = process.stdin;
	if (!stdin.isTTY) {
		const chunks: Buffer[] = [];
		for await (const chunk of stdin) {
			chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
		}
		return Buffer.concat(chunks).toString("utf8").trim();
	}
	write(prompt);
	stdin.setRawMode(true);
	stdin.resume();
	try {
		return await new Promise<string | undefined>((resolve) => {
			let text = "";
			const onData = (data: Buffer) => {
				for (const char of data.toString("utf8")) {
					if (char === "\r" || char === "\n") {
						stdin.off("data", onData);
						resolve(text);
						return;
					}
					if (char === "\u0003" || char === "\u0004") {
						stdin.off("data", onData);
						resolve(undefined);
						return;
					}
					if (char === "\u007f" || char === "\b")
						text = [...text].slice(0, -1).join("");
					else if (char >= " ") text += char;
				}
			};
			stdin.on("data", onData);
		});
	} finally {
		stdin.setRawMode(false);
		stdin.pause();
		write("\n");
	}
}

/** Reads one line from the terminal, echoed as typed; `undefined` when input ends or is cancelled. */
export async function readLine(
	prompt: string,
	write: (text: string) => void,
): Promise<string | undefined> {
	const { createInterface } = await import("node:readline");
	const rl = createInterface({ input: process.stdin, terminal: false });
	write(prompt);
	try {
		return await new Promise<string | undefined>((resolve) => {
			rl.once("line", (line) => resolve(line));
			rl.once("close", () => resolve(undefined));
		});
	} finally {
		rl.close();
	}
}

/** Runs an OS keychain tool: stdin written, 10 second limit, `undefined` when it cannot start. */
export function runTool(
	cmd: string,
	args: readonly string[],
	stdin: string,
): ToolRun | undefined {
	const result = spawnSync(cmd, [...args], {
		input: stdin,
		encoding: "utf8",
		timeout: 10_000,
	});
	if (result.error !== undefined) return undefined;
	return {
		status: result.status,
		stdout: result.stdout,
		stderr: result.stderr,
	};
}
