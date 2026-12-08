import type { ApiKeySource, ProviderId } from "@pk/schema";
import { ProviderError } from "./errors.ts";

/** The key sent to a provider with no key source (local servers such as Ollama). Not a secret. */
export const NO_KEY_PLACEHOLDER = "pk-no-key";

/** What the credential store holds for a provider (spec 0017 AC-6). */
export type KeyLookupResult =
	| { readonly kind: "found"; readonly key: string }
	| { readonly kind: "missing" }
	| { readonly kind: "unavailable"; readonly reason: string };

/** Looks up a provider's saved key. `cli` passes a cached lookup over the OS keychain. */
export type KeyLookup = (providerId: ProviderId) => KeyLookupResult;

const NO_KEYCHAIN: KeyLookup = () => ({ kind: "missing" });

/**
 * Resolves a provider's API key at the start of a call, so a changed environment variable takes
 * effect on the next call (spec 0017 AC-6). `{ env }` gives that variable's value, else the saved
 * key, else throws `provider.missing_key`. `{ keychain: true }` gives the saved key only, throwing
 * `provider.missing_key` when none is saved and `provider.keychain_unavailable` when no store works.
 * No source gives `NO_KEY_PLACEHOLDER`.
 */
export function resolveApiKey(
	source: ApiKeySource | undefined,
	getEnv: (name: string) => string | undefined,
	providerId: ProviderId,
	keychain: KeyLookup = NO_KEYCHAIN,
): string {
	if (source === undefined) return NO_KEY_PLACEHOLDER;
	if ("env" in source) {
		const value = getEnv(source.env);
		if (value !== undefined && value !== "") return value;
		const saved = keychain(providerId);
		if (saved.kind === "found") return saved.key;
		throw new ProviderError({
			code: "provider.missing_key",
			message: `${source.env} is not set. Export it, or run pk login ${providerId}.`,
			providerId,
		});
	}
	const saved = keychain(providerId);
	switch (saved.kind) {
		case "found":
			return saved.key;
		case "missing":
			throw new ProviderError({
				code: "provider.missing_key",
				message: `No saved key for ${providerId}. Run pk login ${providerId}.`,
				providerId,
			});
		case "unavailable":
			throw new ProviderError({
				code: "provider.keychain_unavailable",
				message: `The keychain is not available: ${saved.reason}. Set the key in an environment variable instead.`,
				providerId,
			});
		default: {
			const unreachable: never = saved;
			return unreachable;
		}
	}
}
