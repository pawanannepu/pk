import { isValidEmail } from "./validate.ts";

/** Registers a person and returns their welcome line. */
export function signup(email: string, name: string): string {
	if (!isValidEmail(email)) throw new Error("invalid email");
	return `welcome ${name} <${email.trim().toLowerCase()}>`;
}
