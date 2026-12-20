/**
 * Kleines Markdown für bericht.md: Überschriften, Listen, Absätze, **fett** und `code`.
 * Ergebnis sind Bausteine, die React als Text rendert – HTML und Links aus dem Bericht kommen
 * nie als Markup an.
 */

export type Inline = { art: 'text' | 'fett' | 'code'; text: string };
export type Block =
	| { art: 'ueberschrift'; ebene: 2 | 3 | 4 | 5 | 6; inhalt: Inline[] }
	| { art: 'absatz'; inhalt: Inline[] }
	| { art: 'liste'; punkte: Inline[][] };

export function inline(text: string): Inline[] {
	const aus: Inline[] = [];
	text.split(/(`[^`]+`)/).forEach((teil, i) => {
		if (i % 2) {
			aus.push({ art: 'code', text: teil.slice(1, -1) });
			return;
		}
		teil.split(/\*\*(.+?)\*\*/).forEach((t, j) => {
			if (t) aus.push({ art: j % 2 ? 'fett' : 'text', text: t });
		});
	});
	return aus;
}

export function markdown(md: string): Block[] {
	const aus: Block[] = [];
	let absatz: string[] = [];
	let liste: string[] = [];
	const schliessen = () => {
		if (absatz.length) aus.push({ art: 'absatz', inhalt: inline(absatz.join(' ')) });
		if (liste.length) aus.push({ art: 'liste', punkte: liste.map(inline) });
		absatz = [];
		liste = [];
	};
	for (const zeile of md.split(/\r?\n/)) {
		const ueberschrift = /^(#{1,6})\s+(.*)$/.exec(zeile);
		const punkt = /^\s*[-*]\s+(.*)$/.exec(zeile);
		if (ueberschrift) {
			schliessen();
			const ebene = Math.max(2, ueberschrift[1].length) as 2 | 3 | 4 | 5 | 6;
			aus.push({ art: 'ueberschrift', ebene, inhalt: inline(ueberschrift[2]) });
		} else if (punkt) {
			if (absatz.length) schliessen();
			liste.push(punkt[1]);
		} else if (!zeile.trim()) {
			schliessen();
		} else {
			if (liste.length) schliessen();
			absatz.push(zeile.trim());
		}
	}
	schliessen();
	return aus;
}
