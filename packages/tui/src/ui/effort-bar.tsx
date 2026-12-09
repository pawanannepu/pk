import { For } from "solid-js";
import {
	type EffortBarState,
	type EffortSlotTone,
	effortCaption,
	effortColumns,
	effortHint,
	effortSlots,
} from "../effort-bar.ts";
import { sanitizeForScreen } from "../text.ts";
import type { TextToken } from "../theme.ts";
import { useHud } from "./context.tsx";
import { Decor, Panel, Words } from "./primitives.tsx";

const SLOT_TONE: Readonly<Record<EffortSlotTone, TextToken>> = {
	selected: "accent",
	supported: "text",
	unsupported: "textDim",
};

/**
 * The `/effort` bar in place of the input (spec 0045 AC-9, AC-11): Faster and Smarter at the ends,
 * a rule with a marker, the five levels under it (the model's own normal, the chosen one in the
 * accent color, the rest dimmed), a caption and the key hint.
 */
export function EffortBar(props: { bar: EffortBarState; width: number }) {
	const hud = useHud();
	const inner = () => Math.max(30, props.width - 3);
	const columns = () => effortColumns(inner());
	const markerAt = () => {
		const marker = props.bar.marker;
		if (marker === undefined) return undefined;
		const index = effortSlots(props.bar).findIndex((s) => s.level === marker);
		return columns().centers[index];
	};
	const rule = () => {
		const at = markerAt();
		const g = hud.glyphs;
		return at === undefined
			? { before: g.rule.repeat(inner()), after: "" }
			: {
					before: g.rule.repeat(at),
					after: g.rule.repeat(Math.max(0, inner() - at - 1)),
				};
	};
	/** Each label with the spaces before it, so they land on their columns. */
	const labels = () => {
		const { starts } = columns();
		let used = 0;
		return effortSlots(props.bar).map((slot, i) => {
			const start = Math.max(used, starts[i] ?? used);
			const gap = " ".repeat(start - used);
			used = start + slot.level.length;
			return { gap, ...slot };
		});
	};
	return (
		<Panel
			width={props.width}
			title={`Effort ${hud.glyphs.info} ${sanitizeForScreen(props.bar.input.ref)}`}
			accent="bracket"
			padX={1}
			fill={hud.theme().surfaceBg}
		>
			<text selectable={false} wrapMode="none">
				<Words tone="textDim">{"Faster"}</Words>
				<Words tone="textDim">
					{`${" ".repeat(Math.max(1, inner() - "Faster".length - "Smarter".length))}Smarter`}
				</Words>
			</text>
			<text selectable={false} wrapMode="none">
				<Decor tone="line">{rule().before}</Decor>
				<Decor tone="accent">
					{markerAt() === undefined ? "" : hud.glyphs.marker}
				</Decor>
				<Decor tone="line">{rule().after}</Decor>
			</text>
			<text selectable={false} wrapMode="none">
				<For each={labels()}>
					{(slot) => (
						<>
							<Words tone="text">{slot.gap}</Words>
							<Words tone={SLOT_TONE[slot.tone]}>{slot.level}</Words>
						</>
					)}
				</For>
			</text>
			<text selectable={false} wrapMode="word">
				<Words tone={props.bar.marker === undefined ? "text" : "textDim"}>
					{sanitizeForScreen(effortCaption(props.bar))}
				</Words>
			</text>
			<text selectable={false} wrapMode="word">
				<Words tone="textDim">{effortHint(props.bar, hud.glyphs)}</Words>
			</text>
		</Panel>
	);
}
