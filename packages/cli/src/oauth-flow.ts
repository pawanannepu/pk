import { createHash, randomBytes } from "node:crypto";
import type { StoredTokens } from "@pk/schema";
import {
	authorizationUrl,
	base64url,
	decodeTokens,
	encodeTokens,
	needsRefresh,
	parseCallback,
	parseTokenResponse,
	pkcePair,
	SignInError,
	type SubscriptionProvider,
	storedTokens,
	tokenAccount,
	tokenRequestBody,
} from "./oauth.ts";

/** A token endpoint call: posts a form, returns status and body. */
export type PostForm = (
	url: string,
	body: URLSearchParams,
	signal: AbortSignal,
) => Promise<{ readonly status: number; readonly body: string }>;

/** The real `PostForm`, over `fetch`. */
export const fetchPostForm: PostForm = async (url, body, signal) => {
	const response = await fetch(url, {
		method: "POST",
		headers: {
			"content-type": "application/x-www-form-urlencoded",
			accept: "application/json",
		},
		body,
		signal,
	});
	return { status: response.status, body: await response.text() };
};

/** What the browser flow needs from outside (spec 0029 AC-6). */
export interface SignInDeps {
	readonly postForm: PostForm;
	/** Opens the link in a browser; the flow also prints it. */
	readonly openBrowser: (url: string) => void;
	readonly print: (text: string) => void;
	readonly now: () => number;
	readonly random?: (size: number) => Uint8Array;
	/** How long to wait for the browser, default 5 minutes. */
	readonly timeoutMs?: number;
}

const DONE_PAGE = `<!doctype html><meta charset="utf-8"><title>pk</title><body style="font-family:sans-serif;padding:2em">Signed in. You can close this tab and return to pk.</body>`;
const FAILED_PAGE = `<!doctype html><meta charset="utf-8"><title>pk</title><body style="font-family:sans-serif;padding:2em">Sign in failed. Return to pk for details.</body>`;

const sha256 = (text: string): Uint8Array =>
	new Uint8Array(createHash("sha256").update(text).digest());

/** Signs in through the browser with PKCE and a loopback redirect; resolves with tokens to store (AC-6). */
export async function signInWithBrowser(
	provider: SubscriptionProvider,
	deps: SignInDeps,
	signal: AbortSignal,
): Promise<StoredTokens> {
	const random =
		deps.random ?? ((size: number) => new Uint8Array(randomBytes(size)));
	const { verifier, challenge } = pkcePair(random(32), sha256);
	const state = base64url(random(16));
	let settle: (result: { code: string } | SignInError) => void = () => {};
	const callback = new Promise<{ code: string } | SignInError>((resolve) => {
		settle = resolve;
	});
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch(request) {
			const url = new URL(request.url);
			if (url.pathname !== provider.redirectPath) {
				return new Response("not found", { status: 404 });
			}
			const result = parseCallback(url, state);
			settle(result);
			return new Response(
				result instanceof SignInError ? FAILED_PAGE : DONE_PAGE,
				{
					headers: { "content-type": "text/html; charset=utf-8" },
				},
			);
		},
	});
	const redirectUri = `http://127.0.0.1:${server.port}${provider.redirectPath}`;
	const timeoutMs = deps.timeoutMs ?? 300_000;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const onAbort = (): void => settle(new SignInError("Sign in was cancelled."));
	signal.addEventListener("abort", onAbort, { once: true });
	try {
		const link = authorizationUrl(provider, { redirectUri, state, challenge });
		deps.print(
			`Opening your browser to sign in to ${provider.label}. If it does not open, visit:\n${link}\n`,
		);
		deps.openBrowser(link);
		timer = setTimeout(
			() =>
				settle(
					new SignInError("Sign in timed out after waiting for the browser."),
				),
			timeoutMs,
		);
		const result = await callback;
		if (result instanceof SignInError) throw result;
		const reply = await deps.postForm(
			provider.tokenUrl,
			tokenRequestBody(provider, {
				kind: "code",
				code: result.code,
				verifier,
				redirectUri,
			}),
			signal,
		);
		return storedTokens(
			parseTokenResponse(reply.status, reply.body),
			deps.now(),
		);
	} finally {
		if (timer !== undefined) clearTimeout(timer);
		signal.removeEventListener("abort", onAbort);
		// Graceful: the browser still gets its page.
		void server.stop(false);
	}
}

/** Exchanges a refresh token for new tokens, keeping the old refresh token when none comes back (AC-4). */
export async function refreshTokens(
	provider: SubscriptionProvider,
	tokens: StoredTokens,
	deps: Pick<SignInDeps, "postForm" | "now">,
	signal: AbortSignal,
): Promise<StoredTokens> {
	if (tokens.refreshToken === undefined) {
		throw new SignInError(
			`The ${provider.label} sign in expired. Run pk login ${provider.id} again.`,
		);
	}
	const reply = await deps.postForm(
		provider.tokenUrl,
		tokenRequestBody(provider, {
			kind: "refresh",
			refreshToken: tokens.refreshToken,
		}),
		signal,
	);
	return storedTokens(
		parseTokenResponse(reply.status, reply.body),
		deps.now(),
		tokens,
	);
}

/** Where tokens are kept: the keychain's secret entries. */
export interface TokenVault {
	readonly getSecret: (account: string) => string | undefined;
	readonly setSecret: (account: string, value: string) => void;
}

/** A current access token for `provider`, refreshed and saved again when close to expiry; undefined when not signed in. */
export async function freshAccessToken(
	provider: SubscriptionProvider,
	vault: TokenVault,
	deps: Pick<SignInDeps, "postForm" | "now">,
	signal: AbortSignal,
): Promise<string | undefined> {
	const value = vault.getSecret(tokenAccount(provider.id));
	const tokens = value === undefined ? undefined : decodeTokens(value);
	if (tokens === undefined) return undefined;
	if (!needsRefresh(tokens, deps.now())) return tokens.accessToken;
	const next = await refreshTokens(provider, tokens, deps, signal);
	vault.setSecret(tokenAccount(provider.id), encodeTokens(next));
	return next.accessToken;
}

/** The command that opens a link in the default browser, or undefined on other systems. Pure. */
export function browserCommand(
	platform: string,
	url: string,
): readonly string[] | undefined {
	switch (platform) {
		case "darwin":
			return ["open", url];
		case "linux":
			return ["xdg-open", url];
		default:
			return undefined;
	}
}

/** Opens `url` in the default browser without waiting; failures are ignored because the link is also printed. */
export function openBrowser(platform: string, url: string): void {
	const command = browserCommand(platform, url);
	if (command === undefined) return;
	try {
		Bun.spawn([...command], {
			stdin: "ignore",
			stdout: "ignore",
			stderr: "ignore",
		});
	} catch {
		// Not installed: the printed link is the way in.
	}
}
