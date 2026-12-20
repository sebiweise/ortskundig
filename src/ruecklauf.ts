/**
 * Rücklauf: In ergaenzungen.csv trägt der Verein pro Jahr ein, wer gespendet hat –
 * Spalten „gespendet_2025“, „gespendet_2026“ … mit „ja“/„x“ oder einem Betrag.
 * Daraus werden Priorität A für treue Spender und die Quote im Bericht.
 */

const SPALTE = /^gespendet_(\d{4})$/;
const NEIN = new Set(['', 'nein', 'n', '0', '-', 'keine', 'abgesagt']);

/** Hat gespendet? Leer, „nein“, „0“ oder „-“ heißt nein; alles andere ja. */
export function istSpende(wert: string): boolean {
	return !NEIN.has(wert.trim().toLowerCase());
}

/** „50“, „50,00 €“, „1.250,50“ → Zahl; „ja“ → undefined. */
export function betrag(wert: string): number | undefined {
	const t = wert.replace(/[€\s]|eur/gi, '');
	if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$/.test(t)) return undefined;
	return Number(t.replaceAll('.', '').replace(',', '.'));
}

/** Jahre mit Spende aus einer Zeile von ergaenzungen.csv, absteigend. */
export function spendenjahre(zeile: Record<string, string>): number[] {
	return Object.entries(zeile)
		.map(([k, v]) => [SPALTE.exec(k)?.[1], v ?? ''] as const)
		.filter(([j, v]) => j && istSpende(v))
		.map(([j]) => Number(j))
		.sort((a, b) => b - a);
}

export interface Rueckblick {
	jahr: number;
	spender: number;
	/** Summe der eingetragenen Beträge (Zeilen mit nur „ja“ zählen nicht mit). */
	summe: number;
	mitBetrag: number;
}

/** Spender und Summe je Jahr, das in ergaenzungen.csv als Spalte vorkommt (neueste zuerst). */
export function rueckblick(zeilen: Record<string, string>[]): Rueckblick[] {
	const jahre = new Set<number>();
	for (const z of zeilen) {
		for (const k of Object.keys(z)) {
			const j = SPALTE.exec(k)?.[1];
			if (j) jahre.add(Number(j));
		}
	}
	return [...jahre]
		.sort((a, b) => b - a)
		.map((jahr) => {
			const werte = zeilen.map((z) => z[`gespendet_${jahr}`] ?? '').filter(istSpende);
			const betraege = werte.map(betrag).filter((b): b is number => b !== undefined);
			return {
				jahr,
				spender: werte.length,
				summe: betraege.reduce((s, b) => s + b, 0),
				mitBetrag: betraege.length
			};
		});
}
