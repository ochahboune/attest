const USER_AGENT = "veille-bot/1.0 (+https://veille.local/about)";
const TIMEOUT_MS = 20_000;

export interface FetchedPage {
	url: string;
	status: number;
	html: string;
	captured_at: string; // ISO 8601 (RFC3339)
}

export async function fetchPage(url: string): Promise<FetchedPage> {
	const ac = new AbortController();
	const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
	try {
		const res = await fetch(url, {
			redirect: "follow",
			signal: ac.signal,
			headers: {
				"User-Agent": USER_AGENT,
				Accept: "text/html,application/xhtml+xml",
				"Accept-Language": "ar,fr;q=0.9,en;q=0.8",
			},
		});
		const html = await res.text();
		return {
			url,
			status: res.status,
			html,
			captured_at: new Date().toISOString(),
		};
	} finally {
		clearTimeout(timer);
	}
}
