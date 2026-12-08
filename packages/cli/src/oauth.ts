import { PkError } from "@pk/env";
import { OAuthTokenResponse, StoredTokens } from "@pk/schema";

/** A provider pk may sign in to with a subscription, and the terms that allow it (spec 0029 AC-1). */
export interface SubscriptionProvider {
	/** The provider id it supplies credentials for. */
	readonly id: string;
	readonly label: string;
	readonly authorizeUrl: string;
	readonly tokenUrl: string;
	readonly clientId: string;
	readonly scopes: readonly string[];
	/** The redirect path on the loopback listener, like `/callback`. */
	readonly redirectPath: string;
	/** Where the provider's third party terms are published. */
	readonly termsUrl: string;
	/** When those terms were last checked, `YYYY-MM-DD`. */
	readonly termsCheckedOn: string;
}

/**
 * Providers offered for subscription sign in. Empty: as checked on 2026-12-08, no provider's
 * published terms allow pk to use a subscription (see spec 0029, "Terms checked").
 */
export const SUBSCRIPTION_PROVIDERS: readonly SubscriptionProvider[] = [];

/** A failed browser sign in (`cli.sign_in`), with a message fit to print. */
export class SignInError extends PkError {
	constructor(message: string) {
		super("cli.sign_in", message);
	}
}

/** The keychain account holding a provider's tokens. Pure. */
export const tokenAccount = (id: string): string => `${id}.oauth`;

/** Base64url without padding (RFC 4648 section 5). Pure. */
export function base64url(bytes: Uint8Array): string {
	return Buffer.from(bytes)
		.toString("base64")
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");
}

/** A PKCE pair (RFC 7636): `verifier` from 32 random bytes, `challenge` its S256 hash (AC-2). Pure. */
export function pkcePair(
	random: Uint8Array,
	sha256: (text: string) => Uint8Array,
): { readonly verifier: string; readonly challenge: string } {
	const verifier = base64url(random);
	return { verifier, challenge: base64url(sha256(verifier)) };
}

/** The browser link that starts sign in (AC-2). Pure. */
export function authorizationUrl(
	provider: SubscriptionProvider,
	input: {
		readonly redirectUri: string;
		readonly state: string;
		readonly challenge: string;
	},
): string {
	const url = new URL(provider.authorizeUrl);
	url.searchParams.set("response_type", "code");
	url.searchParams.set("client_id", provider.clientId);
	url.searchParams.set("redirect_uri", input.redirectUri);
	url.searchParams.set("scope", provider.scopes.join(" "));
	url.searchParams.set("state", input.state);
	url.searchParams.set("code_challenge", input.challenge);
	url.searchParams.set("code_challenge_method", "S256");
	return url.toString();
}

/** The authorization code from the redirect, or a `SignInError` to throw (AC-3). Pure. */
export function parseCallback(
	url: URL,
	state: string,
): { readonly code: string } | SignInError {
	if (url.searchParams.get("state") !== state) {
		return new SignInError(
			"The sign in reply did not match this request (state mismatch).",
		);
	}
	const error = url.searchParams.get("error");
	if (error !== null) {
		const detail = url.searchParams.get("error_description");
		return new SignInError(
			`The provider refused sign in: ${error}${detail === null ? "" : ` (${detail})`}.`,
		);
	}
	const code = url.searchParams.get("code");
	return code === null || code === ""
		? new SignInError("The sign in reply had no code.")
		: { code };
}

/** The form body for the token endpoint: a code exchange or a refresh. Pure. */
export function tokenRequestBody(
	provider: SubscriptionProvider,
	grant:
		| {
				readonly kind: "code";
				readonly code: string;
				readonly verifier: string;
				readonly redirectUri: string;
		  }
		| { readonly kind: "refresh"; readonly refreshToken: string },
): URLSearchParams {
	switch (grant.kind) {
		case "code":
			return new URLSearchParams({
				grant_type: "authorization_code",
				code: grant.code,
				code_verifier: grant.verifier,
				redirect_uri: grant.redirectUri,
				client_id: provider.clientId,
			});
		case "refresh":
			return new URLSearchParams({
				grant_type: "refresh_token",
				refresh_token: grant.refreshToken,
				client_id: provider.clientId,
			});
		default: {
			const never: never = grant;
			return never;
		}
	}
}

/** Tokens to store from a token reply; a refresh keeps `previous`'s refresh token when none came (AC-4). Pure. */
export function storedTokens(
	response: OAuthTokenResponse,
	now: number,
	previous?: StoredTokens,
): StoredTokens {
	const refreshToken = response.refresh_token ?? previous?.refreshToken;
	const scope = response.scope ?? previous?.scope;
	return {
		accessToken: response.access_token,
		...(refreshToken === undefined ? {} : { refreshToken }),
		...(response.expires_in === undefined
			? {}
			: { expiresAt: now + response.expires_in * 1000 }),
		...(scope === undefined ? {} : { scope }),
	};
}

/** How long before expiry tokens are refreshed. */
export const REFRESH_SKEW_MS = 60_000;

/** True when the access token expires within a minute (AC-4). Pure. */
export function needsRefresh(tokens: StoredTokens, now: number): boolean {
	return (
		tokens.expiresAt !== undefined && tokens.expiresAt - now < REFRESH_SKEW_MS
	);
}

/** Tokens as a keychain value: base64url JSON (AC-5). Pure. */
export function encodeTokens(tokens: StoredTokens): string {
	return base64url(new TextEncoder().encode(JSON.stringify(tokens)));
}

/** Tokens back from a keychain value, or undefined when it is not valid. Pure. */
export function decodeTokens(value: string): StoredTokens | undefined {
	try {
		const text = Buffer.from(value, "base64url").toString("utf8");
		const parsed = StoredTokens.safeParse(JSON.parse(text));
		return parsed.success ? parsed.data : undefined;
	} catch {
		return undefined;
	}
}

/** Parses a token endpoint reply body, or throws `SignInError`. */
export function parseTokenResponse(
	status: number,
	body: string,
): OAuthTokenResponse {
	if (status < 200 || status > 299) {
		throw new SignInError(`The token endpoint answered ${status}.`);
	}
	let raw: unknown;
	try {
		raw = JSON.parse(body);
	} catch {
		throw new SignInError("The token endpoint did not answer with JSON.");
	}
	const parsed = OAuthTokenResponse.safeParse(raw);
	if (!parsed.success) {
		throw new SignInError("The token endpoint's answer had no access token.");
	}
	return parsed.data;
}
