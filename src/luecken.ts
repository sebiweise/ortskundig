/**
 * Lücken in OpenStreetMap: Straßen mit mehreren Gewerbegebäuden, zu denen OSM keinen Betrieb
 * kennt. Der Bericht nennt sie als Checkliste zum Abgehen – die Firmen dort fehlen in der Liste,
 * weil sie niemand eingetragen hat.
 */
import { abstand, innen, normalisiereStrasse, type OsmStrassen, type Punkt } from './bezirke.ts';
import { BETRIEB_GEBAEUDE, BETRIEB_SCHLUESSEL } from './firmen.ts';
import type { Firma, OsmElement } from './typen.ts';

/** Unbenanntes Gewerbegebäude (Außenring) mit Adresse, soweit in OSM eingetragen. */
export interface Gewerbegebaeude {
	ring: Punkt[];
	strasse: string;
	hausnummer: string;
}

export interface Luecke {
	strasse: string;
	gebaeude: number;
	hausnummern: string[];
	/** ein Gebäude in der Mitte der Reihe, für den Link zur Karte */
	lat: number;
	lon: number;
}

interface Flaeche {
	geometry: { type: string; coordinates: unknown } | null;
	properties: Record<string, string | number | null> | null;
}

/** Ein Betrieb gehört zum Gebäude, wenn er darin liegt oder höchstens so weit daneben (m). */
const NAHE = 15;
/** Weiter entfernte Straßen (m) gelten nicht mehr als die Straße des Gebäudes. */
const STRASSE_MAX = 150;

/** Unbenannte Gebäude mit building=industrial, commercial … aus den OSM-Objekten. */
export function gewerbegebaeudeAus(features: Flaeche[]): Gewerbegebaeude[] {
	const gebaeude: Gewerbegebaeude[] = [];
	for (const f of features) {
		const p = f.properties ?? {};
		if (p.name || !BETRIEB_GEBAEUDE.includes(String(p.building))) continue;
		const g = f.geometry;
		const ring =
			g?.type === 'Polygon'
				? (g.coordinates as Punkt[][])[0]
				: g?.type === 'MultiPolygon'
					? (g.coordinates as Punkt[][][])[0]?.[0]
					: undefined;
		if (!ring?.length) continue;
		gebaeude.push({
			ring,
			strasse: String(p['addr:street'] ?? ''),
			hausnummer: String(p['addr:housenumber'] ?? '')
		});
	}
	return gebaeude;
}

type Rahmen = [number, number, number, number];

function rahmen(punkte: Punkt[]): Rahmen {
	const r: Rahmen = [Infinity, Infinity, -Infinity, -Infinity];
	for (const [x, y] of punkte) {
		r[0] = Math.min(r[0], x);
		r[1] = Math.min(r[1], y);
		r[2] = Math.max(r[2], x);
		r[3] = Math.max(r[3], y);
	}
	return r;
}

/** Mindestabstand (m) eines Punkts zum Rahmen – billige Vorprüfung vor dem genauen Abstand. */
function abstandRahmen([x, y]: Punkt, [x0, y0, x1, y1]: Rahmen): number {
	const dx = Math.max(x0 - x, 0, x - x1) * 111_320 * Math.cos((y * Math.PI) / 180);
	const dy = Math.max(y0 - y, 0, y - y1) * 110_540;
	return Math.hypot(dx, dy);
}

/** Benannter Betrieb in OSM – auch solche, die die Config ausschließt (sie sind keine Lücke). */
function istBetrieb(t: Record<string, string>): boolean {
	return (
		!!t.name &&
		([...BETRIEB_SCHLUESSEL, 'amenity', 'tourism', 'leisure'].some((k) => t[k]) ||
			BETRIEB_GEBAEUDE.includes(t.building))
	);
}

/**
 * Zählt je Straße die Gewerbegebäude ohne bekannten Betrieb. Gebäude ohne Adresse zählen zur
 * nächsten benannten Straße. Nur Straßen mit mindestens `mindestens` solchen Gebäuden, die
 * größten Lücken zuerst.
 */
export function findeLuecken(
	gebaeude: Gewerbegebaeude[],
	elements: OsmElement[],
	firmen: Firma[],
	strassen: { linien: OsmStrassen; namen: string[] },
	mindestens = 3
): Luecke[] {
	const adresse = (strasse: string, nr: string) =>
		`${normalisiereStrasse(strasse)}|${nr.toLowerCase().replace(/\s/g, '')}`;
	const punkte: Punkt[] = [];
	const adressen = new Set<string>();
	for (const e of elements) {
		const t = e.tags ?? {};
		if (!istBetrieb(t)) continue;
		const lon = e.lon ?? e.center?.lon;
		const lat = e.lat ?? e.center?.lat;
		if (lon !== undefined && lat !== undefined) punkte.push([lon, lat]);
		if (t['addr:housenumber']) adressen.add(adresse(t['addr:street'] ?? '', t['addr:housenumber']));
	}
	// Firmen aus ergaenzungen.csv haben keine Koordinaten, aber eine Adresse.
	for (const f of firmen) if (f.hausnummer) adressen.add(adresse(f.strasse, f.hausnummer));

	const teile = strassen.namen.flatMap((name) =>
		(strassen.linien.get(normalisiereStrasse(name)) ?? []).map((linie) => ({
			name,
			linie,
			rahmen: rahmen(linie)
		}))
	);
	const naechsteStrasse = (p: Punkt): string => {
		let name = '';
		let best = STRASSE_MAX;
		for (const t of teile) {
			if (abstandRahmen(p, t.rahmen) >= best) continue;
			const d = abstand(p, [t.linie]);
			if (d < best) {
				best = d;
				name = t.name;
			}
		}
		return name;
	};

	const proStrasse = new Map<string, { name: string; mitten: Punkt[]; nummern: Set<string> }>();
	for (const g of gebaeude) {
		if (g.hausnummer && adressen.has(adresse(g.strasse, g.hausnummer))) continue;
		const r = rahmen(g.ring);
		const belegt = punkte.some(
			(p) => abstandRahmen(p, r) <= NAHE && (innen(p, g.ring) || abstand(p, [g.ring]) <= NAHE)
		);
		if (belegt) continue;
		const mitte: Punkt = [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
		const name = g.strasse || naechsteStrasse(mitte);
		if (!name) continue;
		const k = normalisiereStrasse(name);
		const eintrag = proStrasse.get(k) ?? { name, mitten: [], nummern: new Set<string>() };
		eintrag.mitten.push(mitte);
		if (g.hausnummer) eintrag.nummern.add(g.hausnummer);
		proStrasse.set(k, eintrag);
	}

	return [...proStrasse.values()]
		.filter((s) => s.mitten.length >= mindestens)
		.map((s) => {
			const mitten = s.mitten.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
			const [lon, lat] = mitten[Math.floor(mitten.length / 2)];
			return {
				strasse: s.name,
				gebaeude: mitten.length,
				hausnummern: [...s.nummern].sort((a, b) => a.localeCompare(b, 'de', { numeric: true })),
				lat,
				lon
			};
		})
		.sort((a, b) => b.gebaeude - a.gebaeude || a.strasse.localeCompare(b.strasse, 'de'));
}

/** Abschnitt für den Bericht; höchstens `max` Straßen, damit der Pull Request lesbar bleibt. */
export function berichtLuecken(luecken: Luecke[], max = 15): string[] {
	if (!luecken.length) return [];
	const rest = luecken.length - max;
	return [
		'',
		'### Mögliche Lücken: Gewerbegebäude ohne Firma',
		'',
		'An diesen Straßen stehen in OpenStreetMap mehrere Gewerbegebäude, aber ohne Firmennamen. Betriebe dort fehlen vermutlich in der Liste. Am besten einmal abgehen und die Firmen in OpenStreetMap oder in `ergaenzungen.csv` eintragen (Leerstand und Lagerhallen sind auch dabei):',
		'',
		...luecken.slice(0, max).map((l) => {
			const nummern = l.hausnummern.length
				? `, u. a. Nr. ${l.hausnummern.slice(0, 8).join(', ')}`
				: '';
			const karte = `https://www.openstreetmap.org/#map=18/${l.lat.toFixed(5)}/${l.lon.toFixed(5)}`;
			return `- [ ] ${l.strasse}: ${l.gebaeude} Gebäude${nummern} ([Karte](${karte}))`;
		}),
		...(rest > 0 ? ['', `… und ${rest} weitere ${rest === 1 ? 'Straße' : 'Straßen'}.`] : [])
	];
}
