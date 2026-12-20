/**
 * Minimaler robots.txt-Leser: Gruppen für `*` oder unseren User-Agent, `Allow`/`Disallow`
 * mit Präfix-Vergleich, `*` als Platzhalter und `$` als Ende. Der längste Treffer gewinnt,
 * bei Gleichstand `Allow` (wie bei Google). Fehlt die Datei, ist alles erlaubt.
 */

interface Regel {
	erlaubt: boolean;
	muster: string;
}

export function parseRobots(text: string, agent: string): Regel[] {
	const agentKlein = agent.toLowerCase();
	const gruppen: { agents: string[]; regeln: Regel[] }[] = [];
	let aktuelle: { agents: string[]; regeln: Regel[] } | undefined;
	let vorherAgent = false;
	for (const roh of text.split(/\r?\n/)) {
		const zeile = roh.replace(/#.*/, '').trim();
		const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(zeile);
		if (!m) continue;
		const feld = m[1].toLowerCase();
		const wert = m[2].trim();
		if (feld === 'user-agent') {
			if (!vorherAgent || !aktuelle) {
				aktuelle = { agents: [], regeln: [] };
				gruppen.push(aktuelle);
			}
			aktuelle.agents.push(wert.toLowerCase());
			vorherAgent = true;
		} else if ((feld === 'allow' || feld === 'disallow') && aktuelle) {
			vorherAgent = false;
			if (wert) aktuelle.regeln.push({ erlaubt: feld === 'allow', muster: wert });
		} else {
			vorherAgent = false;
		}
	}
	const eigene = gruppen.filter((g) => g.agents.some((a) => a !== '*' && agentKlein.includes(a)));
	const passend = eigene.length ? eigene : gruppen.filter((g) => g.agents.includes('*'));
	return passend.flatMap((g) => g.regeln);
}

function trifft(muster: string, pfad: string): boolean {
	const re = new RegExp(
		'^' +
			muster
				.replace(/[.+?^{}()|[\]\\]/g, '\\$&')
				.replace(/\*/g, '.*')
				.replace(/\\\$$|\$$/, '$')
	);
	return re.test(pfad);
}

export function istErlaubt(regeln: Regel[], url: string): boolean {
	const u = new URL(url);
	const pfad = u.pathname + u.search;
	let bester: Regel | undefined;
	for (const r of regeln) {
		if (!trifft(r.muster, pfad)) continue;
		if (
			!bester ||
			r.muster.length > bester.muster.length ||
			(r.muster.length === bester.muster.length && r.erlaubt)
		)
			bester = r;
	}
	return bester?.erlaubt ?? true;
}

/** Lädt robots.txt einmal pro Origin. Fehler oder Status ≠ 200: alles erlaubt. */
export class RobotsCache {
	private readonly cache = new Map<string, Promise<Regel[]>>();
	private readonly agent: string;
	private readonly timeoutMs: number;

	constructor(agent: string, timeoutMs = 10_000) {
		this.agent = agent;
		this.timeoutMs = timeoutMs;
	}

	async erlaubt(url: string): Promise<boolean> {
		const origin = new URL(url).origin;
		let regeln = this.cache.get(origin);
		if (!regeln) {
			regeln = this.lade(origin);
			this.cache.set(origin, regeln);
		}
		return istErlaubt(await regeln, url);
	}

	private async lade(origin: string): Promise<Regel[]> {
		try {
			const res = await fetch(`${origin}/robots.txt`, {
				headers: { 'User-Agent': this.agent },
				signal: AbortSignal.timeout(this.timeoutMs)
			});
			if (res.status !== 200) return [];
			return parseRobots((await res.text()).slice(0, 500_000), this.agent);
		} catch {
			return [];
		}
	}
}
