import { INIT_PROMPT, INIT_UPDATE_PROMPT } from "@pk/agent";
import type { SlashCommand } from "@pk/tui";

/**
 * `/init` (spec 0015 AC-5): asks the model to write PK.md. With one present, a pick list asks first;
 * the write itself passes the normal permission prompt.
 */
export function initCommand(pkMdExists: () => boolean): SlashCommand {
	return {
		name: "init",
		description: "have pk write a PK.md for this project",
		source: "pk",
		async run(_args, ctx) {
			if (!pkMdExists()) {
				ctx.submit(INIT_PROMPT);
				return;
			}
			const choice = await ctx.pick("PK.md already exists", [
				{ label: "Update the existing PK.md", value: "update" as const },
				{ label: "Cancel", value: "cancel" as const },
			]);
			if (choice === "update") ctx.submit(INIT_UPDATE_PROMPT);
		},
	};
}
