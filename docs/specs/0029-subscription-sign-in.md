# 0029. Subscription sign in: OAuth plumbing (PKCE, loopback redirect, keychain tokens, refresh) with an empty provider allowlist

**Date**: 2026-12-08
**Status**: Proposed

## Summary

pk gets everything needed to sign in with a paid subscription through the browser, but offers no provider yet. As checked on 2026-12-08, no provider's published terms allow pk to do this today. OpenAI describes "Sign in with ChatGPT" for third party apps as a limited trial for approved partners, and pk has not been approved. Anthropic's terms forbid third party apps from offering Claude.ai login or using Free, Pro or Max credentials. So `SUBSCRIPTION_PROVIDERS` is an empty list, and each later entry must record the terms it was checked against.

The plumbing:

- The OAuth 2.0 authorization code flow for native apps (RFC 8252) with PKCE S256 (RFC 7636).
- A one time loopback redirect listener on `127.0.0.1` with a random port and a `state` check.
- The browser opened with `open` or `xdg-open`, and the link also printed.
- The code exchanged for tokens, with the token response parsed with Zod.
- Tokens stored only in the OS keychain (account `<provider>.oauth`).
- Tokens refreshed when they have less than a minute left.

`pk login <provider>` runs the browser flow for a provider on the list, and `pk logout` removes its tokens.

## Requirements

**User stories**:
- As a subscriber of a provider that allows third party tools, I want to sign in through my browser and use pk without an API key.
- As the pk project, I want no provider offered whose terms do not allow it.

**Acceptance criteria**:
- **AC-1**: `SUBSCRIPTION_PROVIDERS` (in `packages/cli/src/oauth.ts`) is empty. Each entry type carries `termsUrl` and `termsCheckedOn`. The spec's terms table records each provider looked at.
- **AC-2**: `pkcePair(bytes, sha256)` makes a 43 to 128 character base64url verifier and its S256 challenge, and matches the RFC 7636 appendix B example. `authorizationUrl` adds `response_type=code`, `client_id`, `redirect_uri`, `scope`, `state`, `code_challenge` and `code_challenge_method=S256`.
- **AC-3**: `parseCallback(url, state)` returns the code, or a `SignInError` when `state` differs, when an `error` parameter is present, or when there is no code.
- **AC-4**: `OAuthTokenResponse` (in `@pk/schema`) parses the token endpoint's JSON. `storedTokens(response, now)` turns `expires_in` into an absolute `expiresAt`. `needsRefresh(tokens, now)` is true within 60 seconds of expiry. A refresh keeps the old refresh token when the response has none.
- **AC-5**: Tokens are encoded as base64url JSON and stored with `KeyStore.setSecret(account, value)`, which accepts base64url values up to 16,384 characters. They are never written to a file or a log.
- **AC-6**: `signInWithBrowser` listens on `127.0.0.1:0`, opens the browser, waits for one callback (5 minute limit, abortable), answers the browser with a short page, closes the listener and exchanges the code. Tests drive it with a fake browser that calls the redirect URL, and a fake token endpoint.
- **AC-7**: `pk login <id>` uses the browser flow when `<id>` is a subscription provider. Otherwise it keeps the API key flow. `pk logout <id>` also removes `<id>.oauth`. With the empty list, behavior is unchanged.

## Terms checked (2026-12-08)

| Provider | Offering | Third party use | Offered by pk |
| --- | --- | --- | --- |
| OpenAI | Sign in with ChatGPT | limited trial for approved partners only | no (not approved) |
| Anthropic | Claude Free, Pro, Max | not allowed for third party apps | never |
| Google | Gemini subscriptions | no published third party sign in for coding agents | no |

## Options considered

- **Where tokens live**: (1) the OS keychain (chosen: the scope requires it); (2) an encrypted file (a key would still be needed somewhere).
- **Redirect**: (1) a loopback listener on a random port (chosen: RFC 8252's recommended method for desktop apps); (2) a device code flow (not offered by every provider; can be added per provider).

## Decision

**Chosen**: PKCE with a loopback redirect, keychain stored tokens, and an empty allowlist until a provider's terms allow it.

## Feature design

- `packages/schema/src/oauth.ts`: `OAuthTokenResponse`, `StoredTokens`.
- `packages/cli/src/oauth.ts`: `SubscriptionProvider`, `SUBSCRIPTION_PROVIDERS`, `pkcePair`, `authorizationUrl`, `parseCallback`, `tokenRequestBody`, `storedTokens`, `needsRefresh`, `encodeTokens`, `decodeTokens`, `SignInError`.
- `packages/cli/src/oauth-flow.ts`: `signInWithBrowser`, `refreshTokens`, `freshAccessToken`.
- `packages/cli/src/keychain.ts`: `setSecret` on every store; `isPlausibleSecret`.
- `packages/cli/src/login.ts`: the subscription branch.

**Critical test scenarios**: the RFC 7636 example; a state mismatch; an error callback; a full fake browser sign in; a refresh that keeps the refresh token; expiry skew; logout removing tokens.

## Build plan

1. Schemas and the pure OAuth helpers; tests.
2. Keychain secrets, the browser flow and login wiring; tests.

## Consequences

**Positive**: when a provider approves pk, adding it is one list entry plus a provider auth hook.
**Negative**: code with no user facing effect today. macOS `security -i` input lines may limit very long tokens, so check this with real tokens before offering a provider.

## Follow-up

- Apply to OpenAI's partner program. If approved, add the entry and make the adapter use `freshAccessToken`.
- Verify macOS keychain storage of long tokens.

## Rationale

Building the standard, provider neutral parts now keeps the eventual integration small, and the empty allowlist keeps pk within every provider's terms.
