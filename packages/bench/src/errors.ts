import { PkError } from "@pk/env";

/** A bad bench input: a configuration file, a report file or an argument. */
export class BenchError extends PkError {
	constructor(message: string) {
		super("bench.input", message);
	}
}
