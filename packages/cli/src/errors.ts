import { PkError } from "@pk/env";

/** A wrong flag or argument found after parsing, like an unknown `--resume` id: exit 2. */
export class UsageError extends PkError {
	constructor(message: string) {
		super("cli.usage", message);
	}
}
