import type { Firma } from './typen.ts';

/**
 * Sammelbezirke: Straßen (optional mit Hausnummernbereich) werden einem Bezirk zugeordnet,
 * damit jede Sammlergruppe ihre eigene Liste bekommt.
 *
 *   "bezirke": { "Richrath": ["Kaiserstraße", "Hauptstraße 1-99"], "Wiescheid": ["Hauptstraße 100-400"] }
 */
export type Bezirke = Record<string, string[]>;

interface Regel {
	bezirk: string;
	strasse: string;
	von?: number;
	bis?: number;
}

/** „Hauptstr.“, „Haupt-Straße“ und „hauptstrasse“ gelten als dieselbe Straße. */
export function normalisiereStrasse(s: string): string {
	return s
		.toLowerCase()
		.replaceAll('ß', 'ss')
		.replace(/str\.?(?=\s|$)/g, 'strasse')
		.replace(/[^a-z0-9äöü]/g, '');
}

const EINTRAG = /^(.*?)(?:\s+(\d+)\s*-\s*(\d+))?$/;

export function regelnAus(bezirke: Bezirke): Regel[] {
	const regeln: Regel[] = [];
	for (const [bezirk, strassen] of Object.entries(bezirke)) {
		for (const eintrag of strassen) {
			const [, name, von, bis] = EINTRAG.exec(eintrag.trim()) ?? [];
			regeln.push({
				bezirk,
				strasse: normalisiereStrasse(name ?? eintrag),
				...(von ? { von: Number(von), bis: Number(bis) } : {})
			});
		}
	}
	return regeln;
}

/** Fehler in der Bezirks-Konfiguration (doppelte Straßen, verdrehte Bereiche). */
export function pruefeBezirke(bezirke: Bezirke): string[] {
	const fehler: string[] = [];
	const ganz = new Map<string, string>();
	for (const r of regelnAus(bezirke)) {
		if (!r.strasse) fehler.push(`„bezirke“ → „${r.bezirk}“: leerer Straßenname.`);
		if (r.von !== undefined && r.bis !== undefined && r.von > r.bis) {
			fehler.push(`„bezirke“ → „${r.bezirk}“: Hausnummernbereich ${r.von}-${r.bis} ist verdreht.`);
		}
		if (r.von === undefined) {
			const vorher = ganz.get(r.strasse);
			if (vorher) {
				fehler.push(
					`„bezirke“: Eine Straße steht ganz in „${vorher}“ und in „${r.bezirk}“. Für geteilte Straßen Hausnummern angeben, z. B. "Hauptstraße 1-99".`
				);
			}
			ganz.set(r.strasse, r.bezirk);
		}
	}
	return fehler;
}

const nummer = (hausnummer: string) => Number(/\d+/.exec(hausnummer)?.[0] ?? NaN);

/**
 * Trägt den Bezirk in `bezirk` ein, sofern ihn nicht schon ergaenzungen.csv gesetzt hat.
 * Bereiche gehen ganzen Straßen vor; ohne Hausnummer zählt nur die ganze Straße.
 * Liefert die Straßen, die keinem Bezirk zugeordnet sind.
 */
export function ordneBezirke(firmen: Firma[], bezirke: Bezirke): string[] {
	const regeln = regelnAus(bezirke);
	if (!regeln.length) return [];
	const offen = new Map<string, string>();
	for (const f of firmen) {
		if (f.bezirk) continue;
		const s = normalisiereStrasse(f.strasse);
		const n = nummer(f.hausnummer);
		const passend =
			regeln.find(
				(r) => r.strasse === s && r.von !== undefined && n >= r.von && n <= (r.bis ?? n)
			) ?? regeln.find((r) => r.strasse === s && r.von === undefined);
		if (passend) f.bezirk = passend.bezirk;
		else if (f.strasse) offen.set(s, f.strasse);
	}
	const deutsch = new Intl.Collator('de');
	return [...offen.values()].sort(deutsch.compare);
}

/** Excel-Blattnamen: höchstens 31 Zeichen, ohne : \ / ? * [ ], eindeutig. */
export function blattName(name: string, vergeben: Set<string>): string {
	const basis =
		name
			.replace(/[:\\/?*[\]]/g, '-')
			.trim()
			.slice(0, 31) || 'Bezirk';
	let kandidat = basis;
	for (let i = 2; vergeben.has(kandidat.toLowerCase()); i++) {
		kandidat = `${basis.slice(0, 31 - ` (${i})`.length)} (${i})`;
	}
	vergeben.add(kandidat.toLowerCase());
	return kandidat;
}

const deutschNum = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });

/** Laufreihenfolge: Straße, dann Hausnummer – so wie die Sammler gehen. */
export function nachLaufweg(firmen: Firma[]): Firma[] {
	return [...firmen].sort(
		(a, b) =>
			(a.strasse ? 0 : 1) - (b.strasse ? 0 : 1) ||
			deutschNum.compare(a.strasse, b.strasse) ||
			deutschNum.compare(a.hausnummer, b.hausnummer) ||
			deutschNum.compare(a.name, b.name)
	);
}
