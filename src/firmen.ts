import { spendenjahre } from './ruecklauf.ts';
import { type Config, type Firma, type OsmElement, FELDER, leereFirma } from './typen.ts';

/** Schlüssel, bei denen jeder Wert ein Betrieb ist (shop=*, craft=* …). */
export const BETRIEB_SCHLUESSEL = [
	'shop',
	'craft',
	'office',
	'healthcare',
	'industrial',
	'company'
];
/** Gebäudearten, die mit Namen als Betrieb zählen. */
export const BETRIEB_GEBAEUDE = [
	'commercial',
	'industrial',
	'office',
	'retail',
	'warehouse',
	'manufacture'
];

function tag(t: Record<string, string>, ...keys: string[]): string {
	for (const k of keys) if (t[k]?.trim()) return t[k].trim();
	return '';
}

/**
 * Kategorie eines Betriebs („shop=bakery“) oder leer, wenn das Objekt kein Betrieb ist.
 * Dieselbe Auswahl wie die Overpass-Abfrage: Bei Geofabrik kommen alle benannten Objekte an
 * (Schulen, Parkplätze, Schutzhütten …), gefiltert wird erst hier.
 */
export function kategorie(
	t: Record<string, string>,
	cfg: Pick<Config, 'amenity' | 'tourism'>
): string {
	for (const k of BETRIEB_SCHLUESSEL) if (t[k]) return `${k}=${t[k]}`;
	if (t.amenity && cfg.amenity.includes(t.amenity)) return `amenity=${t.amenity}`;
	if (t.tourism && cfg.tourism.includes(t.tourism)) return `tourism=${t.tourism}`;
	if (t.building && BETRIEB_GEBAEUDE.includes(t.building)) return `building=${t.building}`;
	return '';
}

/** "Langenfeld (Rheinland)" → "Langenfeld": Klammerzusätze weg, einheitlich für Serienbriefe. */
export function normalisiereOrt(ort: string): string {
	return ort.replace(/\s*\(.*\)\s*$/, '').trim();
}

/**
 * E-Mail aus OSM vereinheitlichen: `mailto:` weg, bei mehreren Adressen die erste,
 * Domain klein (der lokale Teil bleibt, wie er ist). Ungültiges wird verworfen.
 */
export function normalisiereEmail(roh: string): string {
	const erste = roh
		.replace(/^mailto:/i, '')
		.split(/[;,\s]+/)
		.find(Boolean);
	if (!erste) return '';
	const at = erste.lastIndexOf('@');
	if (at < 1 || !/^[^@\s]+\.[a-z]{2,}$/i.test(erste.slice(at + 1))) return '';
	return `${erste.slice(0, at)}@${erste.slice(at + 1).toLowerCase()}`;
}

/** Schlüssel für den Abgleich ohne osm_id: Name, Straße und Hausnummer, vereinheitlicht. */
export function vergleichsSchluessel(name: string, strasse = '', hausnummer = ''): string {
	const norm = (s: string) =>
		s
			.toLowerCase()
			.replace(/ß/g, 'ss')
			.replace(/str(\.|asse)?\b/g, 'strasse')
			.replace(/[^a-z0-9äöü]/g, '');
	return [norm(name), norm(strasse), norm(hausnummer)].join('|');
}

function koordinaten(e: OsmElement): [number, number] | undefined {
	const lat = e.lat ?? e.center?.lat;
	const lon = e.lon ?? e.center?.lon;
	return lat === undefined || lon === undefined ? undefined : [lat, lon];
}

function abstandMeter(a: Firma, b: { lat: number; lon: number }): number {
	const lat = Number(a.lat);
	return Math.hypot(
		(b.lat - lat) * 111_320,
		(b.lon - Number(a.lon)) * 111_320 * Math.cos((lat * Math.PI) / 180)
	);
}

const gefuellt = (f: Firma) => Object.values(f).filter(Boolean).length;

/** Leere Felder von `ziel` aus `quelle` auffüllen. */
function ergaenzeFelder(ziel: Firma, quelle: Firma): Firma {
	for (const k of FELDER) if (!ziel[k] && quelle[k]) ziel[k] = quelle[k];
	return ziel;
}

export interface Statistik {
	adressenErgaenzt: number;
	plzErgaenzt: number;
	dublettenZusammengefuehrt: number;
}

/** OSM-Elemente → Firmen, mit Adress-Ergänzung und Zusammenführung von Dubletten. */
export function elementeZuFirmen(
	elements: OsmElement[],
	cfg: Config
): { firmen: Firma[]; statistik: Statistik } {
	const ausschluss = new Set(cfg.ausschluss_namen.map((n) => n.toLowerCase()));
	const ausschlussKat = new Set(cfg.ausschluss_kategorien ?? []);
	const firmen: Firma[] = [];
	for (const e of elements) {
		const t = e.tags ?? {};
		const name = tag(t, 'name');
		const kat = kategorie(t, cfg);
		if (!name || !kat || ausschluss.has(name.toLowerCase()) || ausschlussKat.has(kat)) continue;
		const pos = koordinaten(e);
		firmen.push({
			...leereFirma(),
			osm_id: `${e.type}/${e.id}`,
			name,
			kategorie: kat,
			kette: tag(t, 'brand') || (t['brand:wikidata'] ? 'ja' : ''),
			strasse: tag(t, 'addr:street'),
			hausnummer: tag(t, 'addr:housenumber'),
			plz: tag(t, 'addr:postcode'),
			ort: normalisiereOrt(tag(t, 'addr:city')) || cfg.ort,
			website: tag(t, 'website', 'contact:website', 'url'),
			telefon: tag(t, 'phone', 'contact:phone'),
			email: normalisiereEmail(tag(t, 'email', 'contact:email')),
			quelle: 'OSM',
			osm_link: `https://www.openstreetmap.org/${e.type}/${e.id}`,
			lat: pos ? pos[0].toFixed(6) : '',
			lon: pos ? pos[1].toFixed(6) : ''
		});
	}
	const adressen = elements.filter((e) => !e.tags?.name && e.tags?.['addr:street']);
	const { adressenErgaenzt, plzErgaenzt } = ergaenzeAdressen(firmen, adressen, cfg.plz_standard);
	const zusammengefuehrt = fuehreDublettenZusammen(firmen);
	return {
		firmen: zusammengefuehrt,
		statistik: {
			adressenErgaenzt,
			plzErgaenzt,
			dublettenZusammengefuehrt: firmen.length - zusammengefuehrt.length
		}
	};
}

/**
 * Gleicher Name und höchstens `maxMeter` entfernt (z. B. Gebäude + Punkt derselben
 * Tankstelle mit verschiedenen Hausnummern) = eine Firma. Der vollständigere Eintrag
 * bleibt, leere Felder kommen vom anderen. Filialen einer Kette liegen weiter auseinander.
 */
export function fuehreDublettenZusammen(firmen: Firma[], maxMeter = 50): Firma[] {
	const ergebnis: Firma[] = [];
	for (const f of [...firmen].sort((a, b) => gefuellt(b) - gefuellt(a))) {
		const name = f.name.toLowerCase();
		const gleich = ergebnis.find(
			(g) =>
				g.name.toLowerCase() === name &&
				(g.lat && f.lat
					? abstandMeter(g, { lat: Number(f.lat), lon: Number(f.lon) }) <= maxMeter
					: vergleichsSchluessel(g.name, g.strasse, g.hausnummer) ===
						vergleichsSchluessel(f.name, f.strasse, f.hausnummer))
		);
		if (gleich) ergaenzeFelder(gleich, f);
		else ergebnis.push(f);
	}
	return ergebnis;
}

interface Adresse {
	lat: number;
	lon: number;
	tags: Record<string, string>;
}

/**
 * Firmen ohne Straße bekommen die nächste Hausadresse im Umkreis von `maxMeter`.
 * Firmen mit Straße, aber ohne PLZ, bekommen die PLZ der nächsten Adresse in derselben
 * Straße, sonst `plzStandard`.
 */
export function ergaenzeAdressen(
	firmen: Firma[],
	adressen: OsmElement[],
	plzStandard = '',
	maxMeter = 40
): { adressenErgaenzt: number; plzErgaenzt: number } {
	const zelle = (lat: number, lon: number) => `${Math.floor(lat * 1000)}|${Math.floor(lon * 1000)}`;
	const raster = new Map<string, Adresse[]>();
	const proStrasse = new Map<string, Adresse[]>();
	for (const a of adressen) {
		const pos = koordinaten(a);
		if (!pos) continue;
		const eintrag = { lat: pos[0], lon: pos[1], tags: a.tags ?? {} };
		const k = zelle(...pos);
		raster.set(k, [...(raster.get(k) ?? []), eintrag]);
		const s = eintrag.tags['addr:street'].toLowerCase();
		proStrasse.set(s, [...(proStrasse.get(s) ?? []), eintrag]);
	}

	const naechste = (f: Firma, kandidaten: Adresse[], max: number) => {
		let bester: Adresse | undefined;
		let dist = max;
		for (const a of kandidaten) {
			const d = abstandMeter(f, a);
			if (d < dist) {
				bester = a;
				dist = d;
			}
		}
		return bester ? { adresse: bester, dist } : undefined;
	};

	let adressenErgaenzt = 0;
	let plzErgaenzt = 0;
	for (const f of firmen) {
		if (!f.lat) continue;
		if (!f.strasse) {
			const lat = Number(f.lat);
			const lon = Number(f.lon);
			const umgebung: Adresse[] = [];
			for (const dy of [-1, 0, 1])
				for (const dx of [-1, 0, 1])
					umgebung.push(
						...(raster.get(`${Math.floor(lat * 1000) + dy}|${Math.floor(lon * 1000) + dx}`) ?? [])
					);
			const treffer = naechste(f, umgebung, maxMeter);
			if (treffer) {
				f.strasse = treffer.adresse.tags['addr:street'];
				f.hausnummer = treffer.adresse.tags['addr:housenumber'];
				f.plz ||= treffer.adresse.tags['addr:postcode'] ?? '';
				f.quelle = `OSM, Adresse ermittelt (~${Math.round(treffer.dist)} m)`;
				adressenErgaenzt++;
			}
		}
		if (f.strasse && !f.plz) {
			const mitPlz = (proStrasse.get(f.strasse.toLowerCase()) ?? []).filter(
				(a) => a.tags['addr:postcode']
			);
			f.plz = naechste(f, mitPlz, Infinity)?.adresse.tags['addr:postcode'] ?? plzStandard;
			if (f.plz) plzErgaenzt++;
		}
	}
	return { adressenErgaenzt, plzErgaenzt };
}

const JA = new Set(['ja', 'x', '1', 'true']);
const UEBERNEHMEN = [
	'prioritaet',
	'ansprechpartner',
	'kontaktperson',
	'anrede_name',
	'briefanrede',
	'notiz',
	'email',
	'telefon',
	'website',
	'bezirk'
] as const;

/**
 * Letztes Spendenjahr eintragen; wer in den beiden Vorjahren gespendet hat und keine
 * Priorität vom Verein hat, bekommt A – treue Spender zuerst besuchen.
 */
function spender(f: Firma, zeile: Record<string, string>, jahr?: number): void {
	const zuletzt = spendenjahre(zeile).find((j) => jahr === undefined || j < jahr);
	if (zuletzt === undefined) return;
	f.gespendet_zuletzt = String(zuletzt);
	if (!f.prioritaet && jahr !== undefined && jahr - zuletzt <= 2) f.prioritaet = 'A';
}

export interface VerwaisteErgaenzung {
	osm_id: string;
	name: string;
	grund: string;
}

/**
 * ergaenzungen.csv einmischen: Notizen zu OSM-Firmen, Ausschlüsse und Firmen, die in
 * OSM fehlen. Passt die osm_id nicht mehr (z. B. Punkt in OSM zu Gebäude umgewandelt),
 * wird über Name und Adresse gesucht; was gar nicht passt, kommt in `verwaist`.
 */
/**
 * Firmen aus ergaenzungen.csv haben keine Koordinaten. Kennt OSM ihre Hausadresse, bekommen sie
 * deren Position – damit stehen sie auf der Karte und die Bezirkskarte kann sie zuordnen.
 */
export function ergaenzePositionen(firmen: Firma[], elements: OsmElement[]): void {
	const adresse = (strasse: string, hausnummer: string) =>
		vergleichsSchluessel('', strasse, hausnummer);
	const positionen = new Map<string, [number, number]>();
	for (const e of elements) {
		const t = e.tags ?? {};
		const pos = koordinaten(e);
		if (pos && t['addr:street'] && t['addr:housenumber'])
			positionen.set(adresse(t['addr:street'], t['addr:housenumber']), pos);
	}
	for (const f of firmen) {
		if (f.lat || !f.strasse || !f.hausnummer) continue;
		const pos = positionen.get(adresse(f.strasse, f.hausnummer));
		if (!pos) continue;
		f.lat = pos[0].toFixed(6);
		f.lon = pos[1].toFixed(6);
	}
}

export function mischeErgaenzungen(
	firmen: Firma[],
	zeilen: Record<string, string>[],
	ortStandard = '',
	jahr?: number
): { firmen: Firma[]; verwaist: VerwaisteErgaenzung[] } {
	const nachId = new Map(firmen.map((f) => [f.osm_id, f]));
	const verwaist: VerwaisteErgaenzung[] = [];

	const suche = (name: string, strasse: string, hausnummer: string): Firma | undefined => {
		if (!name) return undefined;
		if (strasse) {
			const k = vergleichsSchluessel(name, strasse, hausnummer);
			return [...nachId.values()].find(
				(f) => vergleichsSchluessel(f.name, f.strasse, f.hausnummer) === k
			);
		}
		const gleich = [...nachId.values()].filter((f) => f.name.toLowerCase() === name.toLowerCase());
		return gleich.length === 1 ? gleich[0] : undefined;
	};

	for (const z of zeilen) {
		const wert = (k: string) => (z[k] ?? '').trim();
		const id = wert('osm_id');
		const name = wert('name');
		const aus = JA.has(wert('ausschliessen').toLowerCase());
		const istManuell = id.startsWith('manuell/');
		let ziel = id && !istManuell ? nachId.get(id) : undefined;
		ziel ??= suche(name, wert('strasse'), wert('hausnummer'));

		if (ziel) {
			if (aus) nachId.delete(ziel.osm_id);
			else {
				for (const k of UEBERNEHMEN) if (wert(k)) ziel[k] = wert(k);
				if (wert('kontaktperson') || wert('email') || wert('telefon'))
					ziel.kontakt_quelle = 'Verein';
				spender(ziel, z, jahr);
			}
		} else if (id && !istManuell) {
			verwaist.push({
				osm_id: id,
				name,
				grund: name
					? 'osm_id nicht mehr in OSM, Name/Adresse nicht eindeutig gefunden'
					: 'osm_id nicht mehr in OSM'
			});
		} else if (!aus && name) {
			const manuell = Object.fromEntries(FELDER.map((k) => [k, wert(k)])) as Firma;
			manuell.osm_id = id || `manuell/${name.toLowerCase().replaceAll(' ', '-')}`;
			manuell.quelle = 'manuell';
			manuell.ort ||= ortStandard;
			manuell.kontakt_quelle = 'Verein';
			spender(manuell, z, jahr);
			nachId.set(manuell.osm_id, manuell);
		}
	}
	return { firmen: [...nachId.values()], verwaist };
}

const PRIO: Record<string, number> = { a: 0, b: 1, c: 2 };
const deutsch = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });

/**
 * Priorität A/B/C zuerst, dann lokale Betriebe, Ketten ans Ende, innerhalb nach Straße.
 * Deutsche Sortierung: Ä/Ö/Ü stehen bei A/O/U, „Hauptstr. 9“ vor „Hauptstr. 10“.
 */
export function sortiere(firmen: Firma[]): Firma[] {
	const rang = (f: Firma) => [
		PRIO[f.prioritaet.trim().toLowerCase()] ?? 3,
		f.kette ? 1 : 0,
		f.strasse ? 0 : 1
	];
	return [...firmen].sort((a, b) => {
		const ra = rang(a);
		const rb = rang(b);
		for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] - rb[i];
		return (
			deutsch.compare(a.strasse, b.strasse) ||
			deutsch.compare(a.hausnummer, b.hausnummer) ||
			deutsch.compare(a.name, b.name)
		);
	});
}
