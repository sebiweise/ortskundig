/**
 * Kleines Markdown für bericht.md: Überschriften, Listen, Absätze, **fett** und `code`.
 * Ergebnis sind Bausteine, die React als Text rendert – HTML aus dem Bericht kommt nie als Markup
 * an. Links nur auf die Karte von openstreetmap.org: Der Bericht enthält Namen aus OSM, die jeder
 * ändern kann. Andere Links bleiben Text.
 */

export type Inline =
	{ art: 'text' | 'fett' | 'code'; text: string } | { art: 'link'; text: string; ziel: string };

const LINK = /\[([^\][]+)\]\((https:\/\/www\.openstreetmap\.org\/[\w#=/.-]*)\)/;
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
			if (j % 2) {
				aus.push({ art: 'fett', text: t });
				return;
			}
			// split mit zwei Gruppen: Text, Linktext, Ziel, Text, …
			const stuecke = t.split(LINK);
			for (let k = 0; k < stuecke.length; k += 3) {
				if (stuecke[k]) aus.push({ art: 'text', text: stuecke[k] });
				if (k + 2 < stuecke.length)
					aus.push({ art: 'link', text: stuecke[k + 1], ziel: stuecke[k + 2] });
			}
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
		const punkt = /^\s*[-*]\s+(?:\[[ x]\]\s+)?(.*)$/.exec(zeile);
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
