/**
 * Telefonnummern einheitlich schreiben: „Tel.: 02173/12 34-5“ → „+49 2173 12345“.
 * Die Vorwahl lässt sich ohne Verzeichnis nicht sicher abtrennen; erhalten bleibt deshalb die
 * Gruppierung der Quelle, nur Präfix und Trennzeichen werden vereinheitlicht. Mehrere Nummern
 * (durch ; getrennt) bleiben getrennt; was nicht wie eine Nummer aussieht, bleibt unverändert.
 */
export function normalisiereTelefon(roh: string): string {
	return roh
		.split(/\s*;\s*/)
		.map(eineNummer)
		.filter(Boolean)
		.join('; ');
}

function eineNummer(roh: string): string {
	let t = roh
		.replace(/^\s*(tel(efon)?|fon|phone|mobil|handy)\.?\s*:?\s*/i, '')
		.replace(/\(0\)/g, ' ')
		.replace(/[/\-–().]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	if (!/^\+?[\d ]+$/.test(t) || t.replace(/\D/g, '').length < 6) return roh.trim();
	if (t.startsWith('00')) t = `+${t.slice(2)}`;
	else if (/^0[1-9]/.test(t)) t = `+49 ${t.slice(1)}`;
	// „+49 2173 12 34 5“: Ziffernblöcke nach der Vorwahl zusammenziehen.
	const m = /^(\+\d{1,3}) (\d+) (.+)$/.exec(t);
	if (m) t = `${m[1]} ${m[2]} ${m[3].replaceAll(' ', '')}`;
	else t = t.replace(/^(\+\d{2})(\d)/, '$1 $2');
	return t;
}
