import type { PermissionMode } from "@pk/schema";
import { For } from "solid-js";
import { formatCost } from "../format.ts";
import { statusValues, statusWidth } from "../status.ts";
import { cellWidth } from "../text.ts";
import { useHud } from "./context.tsx";
import { Marker, Words } from "./primitives.tsx";

/** The built in hints: only keys that work today (AC-9). */
const BUILT_IN_HINTS = [
	"ctrl+o output",
	"shift+tab mode",
	"ctrl+e files",
	"ctrl+s chats",
	"ctrl+b/f2 rails",
	"ctrl+c quit",
] as const;

/** The legend marker color for a permission mode (AC-9). */
export function modeTone(
	mode: PermissionMode,
): "bracket" | "amber" | "red" | "accent" {
	switch (mode) {
		case "normal":
		case "plan":
			return "bracket";
		case "accept_edits":
			return "amber";
		case "auto":
			return "accent";
		case "skip_all":
			return "red";
		default: {
			const unreachable: never = mode;
			return unreachable;
		}
	}
}

/**
 * The footer status line (spec 0022): mode, model, context use, session tokens and cost on the left;
 * hints on the right. Hints drop from the left first; then the values shrink in `statusValues` order.
 */
export function Footer(props: { width: number; flash?: string }) {
	const hud = useHud();
	const g = hud.glyphs;
	const state = hud.store.state;
	// The live mode: `info.mode`, then each `mode_change` (spec 0006 AC-10).
	const mode = () => state().mode;

	const values = () => {
		const s = state();
		return statusValues(
			{
				mode: s.mode,
				model: s.model,
				...(s.effort === undefined ? {} : { effort: s.effort }),
				totalTokens: s.usage.totalTokens,
				costText: formatCost(s.cost, g.rule),
				contextTokens: s.usage.lastContextTokens,
				...(s.contextWindow === undefined
					? {}
					: { contextWindow: s.contextWindow }),
				ellipsis: g.ellipsis,
			},
			props.width - 1,
		);
	};

	const hints = () => {
		// Status messages sit at the right end, so they are the last to drop.
		const all = [
			...(hud.options.hints ?? []),
			...BUILT_IN_HINTS,
			...(state().turn.status === "running" ? ["esc stop"] : []),
			...(state().submitting ? ["turn running"] : []),
			...(props.flash ? [props.flash] : []),
		];
		const leftWidth = statusWidth(values());
		const room = props.width - leftWidth - 2;
		// Drop from the left until the rest fits.
		const fits = (list: readonly string[]) =>
			cellWidth(list.join(` ${g.info} `)) <= room;
		const kept = all.reduce<readonly string[]>(
			(acc, _, i) =>
				acc.length === 0 && fits(all.slice(i)) ? all.slice(i) : acc,
			[],
		);
		return kept.join(` ${g.info} `);
	};

	const pad = () =>
		Math.max(1, props.width - statusWidth(values()) - cellWidth(hints()) - 1);

	return (
		<text selectable={false} height={1} flexShrink={0} wrapMode="none">
			<span> </span>
			<For each={values()}>
				{(value, i) => (
					<>
						<Marker
							tone={
								i() === 0 ? modeTone(mode()) : value.warn ? "amber" : "bracket"
							}
							value={value.text}
						/>
						<span>{"   "}</span>
					</>
				)}
			</For>
			<span>{" ".repeat(pad())}</span>
			<Words tone="textDim">{hints()}</Words>
		</text>
	);
}
