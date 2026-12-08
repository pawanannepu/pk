import { z } from "zod";

/** An OAuth 2.0 token endpoint's JSON reply (RFC 6749 section 5.1; spec 0029 AC-4). Extra fields are ignored. */
export const OAuthTokenResponse = z.object({
	access_token: z.string().min(1),
	token_type: z.string().optional(),
	expires_in: z.number().int().positive().optional(),
	refresh_token: z.string().min(1).optional(),
	scope: z.string().optional(),
});
/** An OAuth 2.0 token endpoint's JSON reply. */
export type OAuthTokenResponse = z.infer<typeof OAuthTokenResponse>;

/** Subscription tokens as pk keeps them in the keychain (spec 0029 AC-5). `expiresAt` is epoch milliseconds. */
export const StoredTokens = z
	.object({
		accessToken: z.string().min(1),
		refreshToken: z.string().min(1).optional(),
		expiresAt: z.number().int().optional(),
		scope: z.string().optional(),
	})
	.readonly();
/** Subscription tokens as pk keeps them. */
export type StoredTokens = z.infer<typeof StoredTokens>;
