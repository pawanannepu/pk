/**
 * @pk/headless: the `pk -p` runner and its text and JSON output (spec 0025). Answers every permission
 * request with a deny and a note, folds the event stream into a `HeadlessResult`, and never waits on
 * a person.
 */

/** The runner, its pure fold, the formatters and the exit code per status. */
export {
	emptyFold,
	foldHeadless,
	HEADLESS_DENY_NOTE,
	HEADLESS_EXIT,
	type HeadlessFold,
	type HeadlessRunInput,
	type HeadlessSession,
	type HeadlessTimer,
	headlessJson,
	headlessResult,
	headlessText,
	runHeadless,
} from "./run.ts";
