/** Registers a person and returns their welcome line. */
export function signup(email: string, name: string): string {
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
		throw new Error("invalid email");
	}
	return `welcome ${name} <${email.trim().toLowerCase()}>`;
}
