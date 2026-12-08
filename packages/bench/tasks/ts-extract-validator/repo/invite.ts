/** Invites a list of people and returns one line per valid address, skipping bad ones. */
export function invite(emails: readonly string[]): string[] {
	const lines: string[] = [];
	for (const email of emails) {
		if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
			lines.push(`invited ${email.trim().toLowerCase()}`);
		}
	}
	return lines;
}
