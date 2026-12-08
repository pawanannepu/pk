import {
	type MarkdownBlock,
	type Renderable,
	RGBA,
	SyntaxStyle,
	TextRenderable,
} from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { createMemo, onCleanup } from "solid-js";
import { highlightsCode, markdownStyles } from "../markdown-style.ts";
import { sanitizeForScreen } from "../text.ts";
import { useHud } from "./context.tsx";

/**
 * A reply rendered as markdown (spec 0013 AC-1 to AC-4). `streaming` stays true while the segment
 * is open, so OpenTUI holds an undecided last line instead of flipping its block kind.
 */
export function ReplyMarkdown(props: { text: string; streaming: boolean }) {
	const hud = useHud();
	const renderer = useRenderer();
	const style = createMemo(() => {
		const made = SyntaxStyle.fromStyles(
			{ ...markdownStyles(hud.theme()) },
			renderer.nativeScene,
		);
		onCleanup(() => made.destroy());
		return made;
	});
	const highlight = () =>
		highlightsCode(hud.theme(), hud.highlighter !== undefined);
	// Without a highlighter, code blocks become plain text so OpenTUI never starts its global client (AC-4).
	const plainCode = (block: MarkdownBlock): Renderable | undefined => {
		if (block.kind !== "code") return undefined;
		const fg = hud.theme().amber.fg ?? RGBA.defaultForeground();
		return new TextRenderable(renderer, {
			content: sanitizeForScreen(block.text.replace(/\n$/, "")),
			fg,
			width: "100%",
			wrapMode: "char",
			flexShrink: 0,
		});
	};
	return (
		<markdown
			content={sanitizeForScreen(props.text)}
			streaming={props.streaming}
			syntaxStyle={style()}
			conceal={true}
			taskMarkers={{
				unchecked: hud.glyphs.taskOpen,
				checked: hud.glyphs.taskDone,
			}}
			tableOptions={{
				style: "columns",
				wrapMode: "word",
				selectable: true,
			}}
			{...(highlight()
				? { treeSitterClient: hud.highlighter?.client() }
				: { renderBlock: plainCode })}
			flexShrink={0}
		/>
	);
}
