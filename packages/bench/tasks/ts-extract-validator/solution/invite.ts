import { isValidEmail } from "./validate.ts";

/** Invites a list of people and returns one line per valid address, skipping bad ones. */
export function invite(emails: readonly string[]): string[] {
	return emails
		.filter((email) => isValidEmail(email))
		.map((email) => `invited ${email.trim().toLowerCase()}`);
}
