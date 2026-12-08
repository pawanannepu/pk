const NAMED: Readonly<Record<string, string>> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: "\u00a0",
	copy: "©",
	reg: "®",
	hellip: "…",
	mdash: "—",
	ndash: "–",
	lsquo: "‘",
	rsquo: "’",
	ldquo: "“",
	rdquo: "”",
	laquo: "«",
	raquo: "»",
	middot: "·",
	bull: "•",
	times: "×",
};

/** Decodes named and numeric HTML entities (spec 0036 AC-1). Pure. */
export function decodeEntities(text: string): string {
	return text.replace(
		/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
		(whole, body: string) => {
			if (body.startsWith("#")) {
				const code =
					body[1] === "x" || body[1] === "X"
						? Number.parseInt(body.slice(2), 16)
						: Number.parseInt(body.slice(1), 10);
				return Number.isFinite(code) && code > 0 && code <= 0x10ffff
					? String.fromCodePoint(code)
					: whole;
			}
			return NAMED[body.toLowerCase()] ?? whole;
		},
	);
}

const DROP = [
	"title",
	"script",
	"style",
	"noscript",
	"svg",
	"head",
	"nav",
	"footer",
	"template",
	"iframe",
];
const BLOCK =
	/<\/?(?:p|div|section|article|main|header|aside|table|tr|ul|ol|dl|dt|dd|blockquote|pre|figure|figcaption|form|hr|h[1-6])\b[^>]*>/gi;

const strip = (html: string): string =>
	decodeEntities(html.replace(/<[^>]*>/g, ""));

/** Readable text from HTML, and the page title (AC-1). Pure. */
export function htmlToText(html: string): {
	readonly title: string | undefined;
	readonly text: string;
} {
	const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
	const title =
		titleMatch?.[1] === undefined
			? undefined
			: strip(titleMatch[1]).trim() || undefined;
	let body = html.replace(/<!--[\s\S]*?-->/g, "");
	for (const tag of DROP) {
		body = body.replace(
			new RegExp(`<${tag}\\b[\\s\\S]*?</${tag}\\s*>`, "gi"),
			"",
		);
	}
	body = body
		.replace(
			/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi,
			(_m, level: string, inner: string) => {
				const text = strip(inner).replace(/\s+/g, " ").trim();
				return text === ""
					? "\n"
					: `\n\n${"#".repeat(Number(level))} ${text}\n\n`;
			},
		)
		.replace(
			/<a\b[^>]*?href\s*=\s*("([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a\s*>/gi,
			(
				_m,
				_q,
				dq: string | undefined,
				sq: string | undefined,
				inner: string,
			) => {
				const href = decodeEntities(dq ?? sq ?? "");
				const text = strip(inner).replace(/\s+/g, " ").trim();
				if (text === "") return "";
				return /^https?:\/\//i.test(href) && href !== text
					? `${text} (${href})`
					: text;
			},
		)
		.replace(
			/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi,
			(_m, inner: string) =>
				`\n\n\`\`\`\n${strip(inner).replace(/\n+$/, "")}\n\`\`\`\n\n`,
		)
		.replace(/<li\b[^>]*>/gi, "\n- ")
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<\/?t[dh]\b[^>]*>/gi, " ")
		.replace(BLOCK, "\n\n");
	// Keep code blocks' own spacing; tidy the rest.
	const parts = body.split(/(\n```\n[\s\S]*?\n```\n)/);
	const text = parts
		.map((part) =>
			part.startsWith("\n```\n")
				? part
				: strip(part)
						.replace(/[ \t ]+/g, " ")
						.replace(/ *\n */g, "\n"),
		)
		.join("")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
	return { title, text };
}
