import { JSDOM } from "jsdom";
import { Readability } from "@mozilla/readability";

/**
 * HTML → cleaned plaintext, the source of truth for extraction.
 *
 * We try Readability first (mercurial about very short official
 * pages), and fall back to a full-body text pass if it returns
 * nothing usable.
 */
export function cleanHtml(html: string, url: string): string {
	const dom = new JSDOM(html, { url });
	try {
		const reader = new Readability(dom.window.document);
		const article = reader.parse();
		if (article?.textContent) {
			const cleaned = normalize(article.textContent);
			if (cleaned.length >= 40) return cleaned;
		}
	} catch {
		// fall through to body-text extraction
	}
	return normalize(dom.window.document.body?.textContent ?? "");
}

function normalize(text: string): string {
	return text
		.replace(/ /g, " ") // NBSP → space
		.replace(/[ \t]+/g, " ")
		.replace(/ *\n */g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}
