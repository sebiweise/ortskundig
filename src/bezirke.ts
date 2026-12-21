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
/**
 * Mit Bezirkskarte darf eine Straße ganz in mehreren Bezirken stehen – die Karte entscheidet
 * dann anhand der Lage.
 */
export function pruefeBezirke(bezirke: Bezirke, mitKarte = false): string[] {
	const fehler: string[] = [];
	const ganz = new Map<string, string>();
	for (const r of regelnAus(bezirke)) {
		if (!r.strasse) fehler.push(`„bezirke“ → „${r.bezirk}“: leerer Straßenname.`);
		if (r.von !== undefined && r.bis !== undefined && r.von > r.bis) {
			fehler.push(`„bezirke“ → „${r.bezirk}“: Hausnummernbereich ${r.von}-${r.bis} ist verdreht.`);
		}
		if (r.von === undefined && !mitKarte) {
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

/** Punkt als [lon, lat]. */
export type Punkt = [number, number];

/**
 * Bezirkskarte: je Bezirk Linien (Straßenzüge) und Flächen aus einer GeoJSON-Datei, z. B. mit
 * geojson.io gezeichnet. Jedes Feature braucht die Eigenschaft „bezirk“.
 */
export interface BezirksKarte {
	linien: Map<string, Punkt[][]>;
	flaechen: Map<string, Punkt[][]>;
}

/** GeoJSON lesen; Fehler verständlich melden. */
export function leseBezirksKarte(geojson: unknown): BezirksKarte {
	const karte: BezirksKarte = { linien: new Map(), flaechen: new Map() };
	const fc = geojson as { type?: string; features?: unknown[] };
	if (fc?.type !== 'FeatureCollection' || !Array.isArray(fc.features)) {
		throw new Error('Bezirkskarte: erwartet eine GeoJSON-FeatureCollection.');
	}
	fc.features.forEach((roh, i) => {
		const f = roh as {
			properties?: { bezirk?: unknown };
			geometry?: { type: string; coordinates: unknown };
		};
		const bezirk = typeof f.properties?.bezirk === 'string' ? f.properties.bezirk.trim() : '';
		if (!bezirk) throw new Error(`Bezirkskarte: Feature ${i + 1} hat keine Eigenschaft „bezirk“.`);
		const g = f.geometry;
		const dazu = (m: Map<string, Punkt[][]>, teile: Punkt[][]) =>
			m.set(bezirk, [...(m.get(bezirk) ?? []), ...teile]);
		if (g?.type === 'LineString') dazu(karte.linien, [g.coordinates as Punkt[]]);
		else if (g?.type === 'MultiLineString') dazu(karte.linien, g.coordinates as Punkt[][]);
		else if (g?.type === 'Polygon') dazu(karte.flaechen, [(g.coordinates as Punkt[][])[0]]);
		else if (g?.type === 'MultiPolygon')
			dazu(
				karte.flaechen,
				(g.coordinates as Punkt[][][]).map((p) => p[0])
			);
		else throw new Error(`Bezirkskarte: Feature ${i + 1} ist weder Linie noch Fläche.`);
	});
	return karte;
}

export const bezirkeDerKarte = (k: BezirksKarte) =>
	[...new Set([...k.linien.keys(), ...k.flaechen.keys()])].sort(
		new Intl.Collator('de', { numeric: true }).compare
	);

/** Abstand in Metern (lokal eben gerechnet – für ein Stadtgebiet genau genug). */
export function abstand(p: Punkt, teile: Punkt[][]): number {
	const kx = 111_320 * Math.cos((p[1] * Math.PI) / 180);
	const ky = 110_540;
	let best = Infinity;
	for (const teil of teile) {
		for (let i = 0; i + 1 < teil.length; i++) {
			const ax = (teil[i][0] - p[0]) * kx;
			const ay = (teil[i][1] - p[1]) * ky;
			const bx = (teil[i + 1][0] - p[0]) * kx;
			const by = (teil[i + 1][1] - p[1]) * ky;
			const dx = bx - ax;
			const dy = by - ay;
			const l = dx * dx + dy * dy;
			const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
			best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
		}
	}
	return best;
}

export function innen(p: Punkt, ring: Punkt[]): boolean {
	let drin = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, yi] = ring[i];
		const [xj, yj] = ring[j];
		if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) drin = !drin;
	}
	return drin;
}

/** Abstand einer Firma zum Bezirk: 0 innerhalb einer Fläche, sonst zur nächsten Linie/Kante. */
function abstandZuBezirk(p: Punkt, karte: BezirksKarte, bezirk: string): number {
	const flaechen = karte.flaechen.get(bezirk) ?? [];
	if (flaechen.some((r) => innen(p, r))) return 0;
	return Math.min(abstand(p, karte.linien.get(bezirk) ?? []), abstand(p, flaechen));
}

/**
 * Trägt den Bezirk in `bezirk` ein, sofern ihn nicht schon ergaenzungen.csv gesetzt hat.
 *
 * Ohne Karte: Bereiche gehen ganzen Straßen vor; ohne Hausnummer zählt nur die ganze Straße.
 * Mit Karte: Die Straßenliste nennt die möglichen Bezirke (ohne Liste: alle der Karte); die Firma
 * kommt in den nächstgelegenen davon, wenn sie höchstens `maxAbstand` Meter von dessen Linie
 * entfernt ist – so werden geteilte und nur abschnittsweise besammelte Straßen richtig zugeordnet.
 * Sonst entscheidet eine Fläche, in der die Firma liegt – unabhängig von der Straßenliste
 * (z. B. Gewerbegebiete, die zu einem Bezirk gehören).
 *
 * Liefert Straßen, die in der Config fehlen dürften (ohne Karte: nicht gelistet; mit Karte ohne
 * Flächen: nicht gelistet, aber nahe an einer Bezirkslinie; mit Flächen: keine, denn die Flächen
 * stecken das Gebiet ab).
 */
export function ordneBezirke(
	firmen: Firma[],
	bezirke: Bezirke,
	karte?: BezirksKarte,
	maxAbstand = 60
): string[] {
	const regeln = regelnAus(bezirke);
	if (!regeln.length && !karte) return [];
	const kartenBezirke = karte ? bezirkeDerKarte(karte) : [];
	const offen = new Map<string, string>();
	for (const f of firmen) {
		if (f.bezirk) continue;
		const s = normalisiereStrasse(f.strasse);
		const n = nummer(f.hausnummer);
		const bereich = regeln.filter(
			(r) => r.strasse === s && r.von !== undefined && n >= r.von && n <= (r.bis ?? n)
		);
		const ganz = regeln.filter((r) => r.strasse === s && r.von === undefined);
		const gelistet = regeln.some((r) => r.strasse === s);
		const kandidaten = [...new Set((bereich.length ? bereich : ganz).map((r) => r.bezirk))];
		const p: Punkt = [Number(f.lon), Number(f.lat)];
		const mitLage = karte && f.lat && f.lon && Number.isFinite(p[0]) && Number.isFinite(p[1]);

		if (!mitLage) {
			if (kandidaten.length === 1) f.bezirk = kandidaten[0];
			else if (f.strasse && !gelistet) offen.set(s, f.strasse);
			continue;
		}
		const pruefen = regeln.length ? kandidaten : kartenBezirke;
		const naechster = pruefen
			.map((b) => ({
				b,
				d: karte.linien.has(b) || karte.flaechen.has(b) ? abstandZuBezirk(p, karte, b) : NaN
			}))
			.filter((x) => !Number.isNaN(x.d))
			.sort((a, b) => a.d - b.d)[0];
		const flaeche = [...karte.flaechen.entries()].find(([, ringe]) =>
			ringe.some((r) => innen(p, r))
		)?.[0];
		if (naechster && naechster.d <= maxAbstand) f.bezirk = naechster.b;
		else if (flaeche) f.bezirk = flaeche;
		else if (
			kandidaten.length === 1 &&
			!karte.linien.has(kandidaten[0]) &&
			!karte.flaechen.has(kandidaten[0])
		) {
			// Bezirk ohne Linien in der Karte: Straßenliste entscheidet.
			f.bezirk = kandidaten[0];
		} else if (
			f.strasse &&
			!gelistet &&
			regeln.length &&
			// Flächen stecken das Gebiet ab: Was außerhalb liegt, gehört nicht dazu.
			!karte.flaechen.size &&
			kartenBezirke.some((b) => abstandZuBezirk(p, karte, b) <= maxAbstand)
		) {
			offen.set(s, f.strasse);
		}
	}
	const deutsch = new Intl.Collator('de');
	return [...offen.values()].sort(deutsch.compare);
}

/** OSM-Straßen im Gebiet: normalisierter Name → Linien. */
export type OsmStrassen = Map<string, Punkt[][]>;

export interface LinienLage {
	/** Median des Abstands der Bezirkslinien zu den OSM-Straßen ihrer Liste, in Metern */
	median: number;
	/** je Bezirk, absteigend nach Abstand */
	bezirke: { bezirk: string; median: number }[];
}

const medianVon = (werte: number[]) => {
	const s = [...werte].sort((a, b) => a - b);
	return s[Math.floor(s.length / 2)];
};

/**
 * Wie gut passen die Linien der Bezirkskarte zu den Straßen, die sie darstellen sollen? Entlang
 * jeder Linie wird alle 15 m der Abstand zur nächsten OSM-Straße aus der Liste des Bezirks
 * gemessen. Liegen die Linien systematisch daneben (verschobene oder falsch skalierte Karte),
 * ordnet „bezirke_abstand“ Firmen falsch zu. undefined, wenn nichts zu vergleichen ist.
 */
export function linienLage(
	karte: BezirksKarte,
	bezirke: Bezirke,
	strassen: OsmStrassen
): LinienLage | undefined {
	const regeln = regelnAus(bezirke);
	const alle: number[] = [];
	const proBezirk: LinienLage['bezirke'] = [];
	for (const [bezirk, linien] of karte.linien) {
		const ziel = [
			...new Set(regeln.filter((r) => r.bezirk === bezirk).map((r) => r.strasse))
		].flatMap((n) => strassen.get(n) ?? []);
		if (!ziel.length) continue;
		const d: number[] = [];
		for (const linie of linien) {
			for (let i = 0; i + 1 < linie.length; i++) {
				const [a, b] = [linie[i], linie[i + 1]];
				const kx = 111_320 * Math.cos((a[1] * Math.PI) / 180);
				const laenge = Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * 110_540);
				const n = Math.max(1, Math.ceil(laenge / 15));
				for (let k = 0; k < n; k++) {
					const p: Punkt = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
					d.push(abstand(p, ziel));
				}
			}
		}
		if (d.length < 10) continue;
		alle.push(...d);
		proBezirk.push({ bezirk, median: medianVon(d) });
	}
	if (!alle.length) return undefined;
	return { median: medianVon(alle), bezirke: proBezirk.sort((a, b) => b.median - a.median) };
}

function editierabstand(a: string, b: string): number {
	let vorher = Array.from({ length: b.length + 1 }, (_, j) => j);
	for (let i = 1; i <= a.length; i++) {
		const zeile = [i];
		for (let j = 1; j <= b.length; j++) {
			zeile[j] = Math.min(
				vorher[j] + 1,
				zeile[j - 1] + 1,
				vorher[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
			);
		}
		vorher = zeile;
	}
	return vorher[b.length];
}

/**
 * Straßen aus „bezirke“, die es in OSM im Gebiet nicht gibt – mit der wahrscheinlich gemeinten
 * Schreibweise („A.-Stader-Straße“ → „August-Stader-Straße“, „Margaretenstraße“ →
 * „Margarethenstraße“). namen: OSM-Straßennamen, wie sie in OSM stehen.
 */
export function unbekannteStrassen(
	bezirke: Bezirke,
	namen: string[]
): { strasse: string; vorschlag?: string }[] {
	const bekannt = new Map(namen.map((n) => [normalisiereStrasse(n), n]));
	const aus: { strasse: string; vorschlag?: string }[] = [];
	const gesehen = new Set<string>();
	for (const eintraege of Object.values(bezirke)) {
		for (const eintrag of eintraege) {
			const name = (EINTRAG.exec(eintrag.trim())?.[1] ?? eintrag).trim();
			const n = normalisiereStrasse(name);
			if (!n || bekannt.has(n) || gesehen.has(n)) continue;
			gesehen.add(n);
			// Abkürzungen wie „A.-Stader-Straße“: „A.“ steht für ein Wort, das mit A beginnt.
			const teile = name
				.split(/[-\s]+/)
				.map((teil) =>
					/^\p{L}\.$/u.test(teil)
						? normalisiereStrasse(teil.slice(0, 1)) + '[a-zäöü]*'
						: normalisiereStrasse(teil)
				);
			const muster = new RegExp('^' + teile.join('') + '$');
			const kandidaten = [...bekannt]
				.map(([norm, original]) => ({
					original,
					wert:
						muster.test(norm) ||
						(Math.min(n.length, norm.length) >= 8 && (norm.includes(n) || n.includes(norm)))
							? 0
							: editierabstand(n, norm)
				}))
				.filter((k) => k.wert <= 2)
				.sort((a, b) => a.wert - b.wert);
			aus.push({ strasse: name, vorschlag: kandidaten[0]?.original });
		}
	}
	return aus;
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
