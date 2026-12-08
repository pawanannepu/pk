import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import type { Settings } from "@pk/schema";
import { isPlausibleSecret, type KeyStore } from "./keychain.ts";
import { runLogin, runLogout } from "./login.ts";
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
	SUBSCRIPTION_PROVIDERS,
	type SubscriptionProvider,
	storedTokens,
	tokenAccount,
} from "./oauth.ts";
import {
	browserCommand,
	freshAccessToken,
	type PostForm,
	signInWithBrowser,
} from "./oauth-flow.ts";

const sha256 = (text: string): Uint8Array =>
	new Uint8Array(createHash("sha256").update(text).digest());

const provider: SubscriptionProvider = {
	id: "acme",
	label: "Acme",
	authorizeUrl: "https://auth.acme.test/authorize",
	tokenUrl: "https://auth.acme.test/token",
	clientId: "pk-client",
	scopes: ["openid", "offline_access"],
	redirectPath: "/callback",
	termsUrl: "https://acme.test/terms",
	termsCheckedOn: "2026-12-08",
};

/** An in memory keychain. */
function memoryStore(): KeyStore & { entries: Map<string, string> } {
	const entries = new Map<string, string>();
	return {
		entries,
		status: () => ({ kind: "available", name: "test keychain" }),
		get: (id) => {
			const key = entries.get(id);
			return key === undefined ? { kind: "missing" } : { kind: "found", key };
		},
		set: (id, key) => {
			entries.set(id, key);
		},
		setSecret: (account, value) => {
			entries.set(account, value);
		},
		remove: (id) => entries.delete(id),
	};
}

describe("terms (AC-1)", () => {
	test("no provider is offered", () => {
		expect(SUBSCRIPTION_PROVIDERS).toEqual([]);
	});
});

describe("PKCE and the authorization link (AC-2)", () => {
	test("matches the RFC 7636 appendix B example", () => {
		const random = new Uint8Array([
			116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187,
			186, 22, 212, 37, 77, 105, 214, 191, 240, 91, 88, 5, 88, 83, 132, 141,
			121,
		]);
		expect(pkcePair(random, sha256)).toEqual({
			verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
			challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
		});
	});

	test("the link carries every parameter", () => {
		const url = new URL(
			authorizationUrl(provider, {
				redirectUri: "http://127.0.0.1:5555/callback",
				state: "st",
				challenge: "ch",
			}),
		);
		expect(Object.fromEntries(url.searchParams)).toEqual({
			response_type: "code",
			client_id: "pk-client",
			redirect_uri: "http://127.0.0.1:5555/callback",
			scope: "openid offline_access",
			state: "st",
			code_challenge: "ch",
			code_challenge_method: "S256",
		});
	});
});

describe("callback (AC-3)", () => {
	const at = (query: string) => new URL(`http://127.0.0.1:1/callback?${query}`);
	test("returns the code", () => {
		expect(parseCallback(at("code=abc&state=s"), "s")).toEqual({ code: "abc" });
	});
	test("refuses a state mismatch, an error and a missing code", () => {
		expect(parseCallback(at("code=abc&state=x"), "s")).toBeInstanceOf(
			SignInError,
		);
		const refused = parseCallback(
			at("error=access_denied&error_description=no&state=s"),
			"s",
		);
		expect(refused instanceof SignInError && refused.message).toContain(
			"access_denied (no)",
		);
		expect(parseCallback(at("state=s"), "s")).toBeInstanceOf(SignInError);
	});
});

describe("tokens (AC-4, AC-5)", () => {
	test("expiry becomes absolute; refresh keeps the old refresh token", () => {
		const first = storedTokens(
			{ access_token: "a1", refresh_token: "r1", expires_in: 3600 },
			1000,
		);
		expect(first).toEqual({
			accessToken: "a1",
			refreshToken: "r1",
			expiresAt: 3_601_000,
		});
		expect(storedTokens({ access_token: "a2" }, 0, first)).toEqual({
			accessToken: "a2",
			refreshToken: "r1",
		});
	});

	test("refresh within a minute of expiry", () => {
		const tokens = { accessToken: "a", expiresAt: 100_000 };
		expect(needsRefresh(tokens, 30_000)).toBe(false);
		expect(needsRefresh(tokens, 50_000)).toBe(true);
		expect(needsRefresh({ accessToken: "a" }, 1e12)).toBe(false);
	});

	test("tokens round trip through a keychain safe value", () => {
		const tokens = { accessToken: "a.b-c", refreshToken: "r", expiresAt: 5 };
		const value = encodeTokens(tokens);
		expect(isPlausibleSecret(value)).toBe(true);
		expect(decodeTokens(value)).toEqual(tokens);
		expect(decodeTokens("not-tokens")).toBeUndefined();
	});

	test("token replies are checked", () => {
		expect(parseTokenResponse(200, '{"access_token":"x"}').access_token).toBe(
			"x",
		);
		expect(() => parseTokenResponse(400, "{}")).toThrow(SignInError);
		expect(() => parseTokenResponse(200, "<html>")).toThrow(SignInError);
		expect(() => parseTokenResponse(200, "{}")).toThrow(SignInError);
	});

	test("long base64url secrets are accepted, others refused", () => {
		expect(isPlausibleSecret("a".repeat(16_384))).toBe(true);
		expect(isPlausibleSecret("a".repeat(16_385))).toBe(false);
		expect(isPlausibleSecret('{"x":1}')).toBe(false);
	});
});

describe("browser sign in (AC-6)", () => {
	test("a fake browser follows the link; the code is exchanged", async () => {
		const posted: URLSearchParams[] = [];
		const postForm: PostForm = async (url, body) => {
			expect(url).toBe(provider.tokenUrl);
			posted.push(body);
			return {
				status: 200,
				body: JSON.stringify({
					access_token: "at",
					refresh_token: "rt",
					expires_in: 60,
				}),
			};
		};
		let page = "";
		const tokens = await signInWithBrowser(
			provider,
			{
				postForm,
				print: () => {},
				now: () => 0,
				openBrowser: (link) => {
					const url = new URL(link);
					const back = new URL(url.searchParams.get("redirect_uri") ?? "");
					back.searchParams.set("code", "the-code");
					back.searchParams.set("state", url.searchParams.get("state") ?? "");
					void fetch(back).then(async (r) => {
						page = await r.text();
					});
				},
			},
			new AbortController().signal,
		);
		expect(tokens).toEqual({
			accessToken: "at",
			refreshToken: "rt",
			expiresAt: 60_000,
		});
		const body = posted[0];
		expect(body?.get("grant_type")).toBe("authorization_code");
		expect(body?.get("code")).toBe("the-code");
		const verifier = body?.get("code_verifier") ?? "";
		expect(verifier.length).toBeGreaterThanOrEqual(43);
		await Bun.sleep(20);
		expect(page).toContain("Signed in");
	});

	test("a wrong state fails, and an abort cancels", async () => {
		const deps = {
			postForm: async () => ({ status: 500, body: "" }),
			print: () => {},
			now: () => 0,
		};
		await expect(
			signInWithBrowser(
				provider,
				{
					...deps,
					openBrowser: (link) => {
						const back = new URL(
							new URL(link).searchParams.get("redirect_uri") ?? "",
						);
						back.search = "code=c&state=wrong";
						void fetch(back);
					},
				},
				new AbortController().signal,
			),
		).rejects.toThrow("state mismatch");
		const abort = new AbortController();
		await expect(
			signInWithBrowser(
				provider,
				{ ...deps, openBrowser: () => abort.abort() },
				abort.signal,
			),
		).rejects.toThrow("cancelled");
	});

	test("browser commands per system", () => {
		expect(browserCommand("darwin", "u")).toEqual(["open", "u"]);
		expect(browserCommand("linux", "u")).toEqual(["xdg-open", "u"]);
		expect(browserCommand("win32", "u")).toBeUndefined();
	});
});

describe("fresh access tokens", () => {
	test("refreshes near expiry and saves the new tokens", async () => {
		const store = memoryStore();
		store.setSecret(
			tokenAccount("acme"),
			encodeTokens({ accessToken: "old", refreshToken: "r", expiresAt: 10 }),
		);
		const vault = {
			getSecret: (account: string) => store.entries.get(account),
			setSecret: store.setSecret,
		};
		const postForm: PostForm = async (_url, body) => {
			expect(body.get("grant_type")).toBe("refresh_token");
			return { status: 200, body: '{"access_token":"new","expires_in":3600}' };
		};
		const signal = new AbortController().signal;
		expect(
			await freshAccessToken(
				provider,
				vault,
				{ postForm, now: () => 0 },
				signal,
			),
		).toBe("new");
		expect(
			decodeTokens(store.entries.get("acme.oauth") ?? "")?.refreshToken,
		).toBe("r");
		expect(
			await freshAccessToken(
				{ ...provider, id: "none" },
				vault,
				{ postForm, now: () => 0 },
				signal,
			),
		).toBeUndefined();
	});
});

describe("pk login and logout with a subscription provider (AC-7)", () => {
	const settings = {} as Settings;
	const io = () => {
		const out: string[] = [];
		const err: string[] = [];
		return {
			out,
			err,
			io: {
				out: (t: string) => out.push(t),
				err: (t: string) => err.push(t),
				readSecret: async () => undefined,
			},
		};
	};

	test("login runs the browser flow and stores tokens; logout removes them", async () => {
		const store = memoryStore();
		const a = io();
		expect(
			await runLogin({
				provider: "acme",
				settings,
				store,
				io: a.io,
				subscription: {
					providers: [provider],
					signIn: async () => ({ accessToken: "t" }),
				},
			}),
		).toBe(0);
		expect(a.out.join("")).toContain("Signed in to Acme");
		expect(decodeTokens(store.entries.get("acme.oauth") ?? "")).toEqual({
			accessToken: "t",
		});
		const b = io();
		expect(
			runLogout({
				provider: "acme",
				settings,
				store,
				io: b.io,
				subscriptions: [provider],
			}),
		).toBe(0);
		expect(b.out.join("")).toContain("Removed the acme sign in");
		expect(store.entries.size).toBe(0);
	});

	test("a failed sign in exits 1 and stores nothing", async () => {
		const store = memoryStore();
		const a = io();
		expect(
			await runLogin({
				provider: "acme",
				settings,
				store,
				io: a.io,
				subscription: {
					providers: [provider],
					signIn: async () => {
						throw new SignInError("nope");
					},
				},
			}),
		).toBe(1);
		expect(a.err.join("")).toContain("nope");
		expect(store.entries.size).toBe(0);
	});

	test("base64url has no padding", () => {
		expect(base64url(new Uint8Array([255, 255]))).toBe("__8");
	});
});
