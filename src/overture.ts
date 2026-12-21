/**
 * Vorschläge aus Overture Maps (offener Datensatz mit Firmenstandorten, CDLA-Permissive-2.0):
 * Firmen im Gebiet, die in OpenStreetMap fehlen. Sie kommen nie direkt in die Liste, sondern in
 * vorschlaege.csv – der Verein prüft sie und übernimmt sie in ergaenzungen.csv.
 *
 * Nur Firmenangaben (Name, Anschrift, Website, Branche). E-Mail, Telefon und Personen aus Overture
 * bleiben außen vor; Kontaktdaten kommen nach der Übernahme wie immer aus dem Impressum.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { browserAgent, userAgent } from './agent.ts';
import { normalisiereStrasse } from './bezirke.ts';
import { normalisiereOrt, vergleichsSchluessel } from './firmen.ts';
import { type Geometrie, imGebiet, ringe } from './geofabrik.ts';
import { type AnschriftStatus, pruefeAnschrift } from './impressum.ts';
import { RobotsCache } from './robots.ts';
import type { Firma, OsmElement } from './typen.ts';

const BUCKET = 'overturemaps-us-west-2';

/** Zeile aus der Overture-Abfrage, siehe `abfrage`. */
export interface OvertureOrt {
	name: string | null;
	anschrift: string | null;
	plz: string | null;
	ort: string | null;
	website: string | null;
	kategorie: string | null;
	bereiche: string[] | null;
	status: string | null;
	bewertung: number | null;
	datensatz: string | null;
	lon: number;
	lat: number;
}

/** Spalten wie ergaenzungen.csv (zum Kopieren ganzer Zeilen), dahinter Angaben zur Prüfung. */
export const VORSCHLAG_FELDER = [
	'osm_id',
	'name',
	'kategorie',
	'strasse',
	'hausnummer',
	'plz',
	'ort',
	'website',
	'telefon',
	'email',
	'kontaktperson',
	'anrede_name',
	'ansprechpartner',
	'prioritaet',
	'notiz',
	'ausschliessen',
	'pruefung',
	'bewertung',
	'quelle',
	'lat',
	'lon'
] as const;
export type Vorschlag = Record<(typeof VORSCHLAG_FELDER)[number], string>;

/** Neueste Ausgabe aus der Ordnerliste des Buckets; alte Ausgaben löscht Overture nach Wochen. */
export function neuesteAusgabe(xml: string): string {
	const ausgaben = [...xml.matchAll(/release\/(\d{4}-\d{2}-\d{2}\.\d+)\//g)].map((m) => m[1]);
	const neueste = ausgaben.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1);
	if (!neueste) throw new Error('keine Ausgabe von Overture Maps gefunden');
	return neueste;
}

/** Abfrage für DuckDB: nur Orte im Rahmen des Gebiets, nur die gebrauchten Spalten. */
export function abfrage(gebiet: Geometrie, ausgabe: string, ziel: string): string {
	const punkte = ringe(gebiet).flat();
	const x = punkte.map((p) => Number(p[0]));
	const y = punkte.map((p) => Number(p[1]));
	const grenze = (werte: number[]) => {
		const min = werte.reduce((a, b) => Math.min(a, b), Infinity);
		const max = werte.reduce((a, b) => Math.max(a, b), -Infinity);
		if (!Number.isFinite(min) || !Number.isFinite(max)) throw new Error('Gebiet ohne Fläche');
		return `${min} AND ${max}`;
	};
	return `INSTALL httpfs; LOAD httpfs;
CREATE SECRET overture (TYPE s3, PROVIDER config, REGION 'us-west-2');
COPY (
	SELECT names.primary AS name, addresses[1].freeform AS anschrift, addresses[1].postcode AS plz,
		addresses[1].locality AS ort, websites[1] AS website, taxonomy.primary AS kategorie,
		taxonomy.hierarchy AS bereiche, operating_status AS status, confidence AS bewertung,
		sources[1].dataset AS datensatz, bbox.xmin AS lon, bbox.ymin AS lat
	FROM read_parquet('s3://${BUCKET}/release/${ausgabe}/theme=places/type=place/*.parquet')
	WHERE bbox.xmin BETWEEN ${grenze(x)} AND bbox.ymin BETWEEN ${grenze(y)}
) TO '${ziel.replaceAll("'", "''")}' (FORMAT json, ARRAY true);`;
}

/** Lädt die Orte im Gebiet. Braucht `duckdb` (die Action installiert es und setzt DUCKDB). */
export async function ladeOverture(
	gebiet: Geometrie,
	arbeitsordner: string
): Promise<OvertureOrt[]> {
	const res = await fetch(
		`https://${BUCKET}.s3.us-west-2.amazonaws.com/?list-type=2&prefix=release/&delimiter=/`,
		{ headers: { 'User-Agent': userAgent() }, signal: AbortSignal.timeout(30_000) }
	);
	if (!res.ok) throw new Error(`Overture Maps nicht erreichbar (HTTP ${res.status})`);
	const ausgabe = neuesteAusgabe(await res.text());
	console.log(`Lade Vorschläge aus Overture Maps ${ausgabe} …`);
	const ziel = path.join(arbeitsordner, 'overture.json');
	try {
		execFileSync(process.env.DUCKDB || 'duckdb', ['-c', abfrage(gebiet, ausgabe, ziel)], {
			stdio: ['ignore', 'ignore', 'pipe'],
			timeout: 5 * 60_000
		});
	} catch (e) {
		const fehler = e as NodeJS.ErrnoException & { stderr?: Buffer };
		if (fehler.code === 'ENOENT')
			throw new Error(
				'Das Programm „duckdb“ fehlt (https://duckdb.org); Pfad notfalls in der Umgebungsvariable DUCKDB angeben.',
				{ cause: e }
			);
		throw new Error(`duckdb: ${fehler.stderr?.toString().trim().slice(0, 500) || fehler.message}`, {
			cause: e
		});
	}
	const orte = JSON.parse(readFileSync(ziel, 'utf8')) as OvertureOrt[];
	return orte.filter((o) => imGebiet([o.lon, o.lat], gebiet));
}

/** Bereiche ohne Betriebe, die man um eine Spende bittet: Ämter, Schulen, Kirchen, Vereine … */
const KEIN_BETRIEB = new Set([
	'community_and_government',
	'education',
	'cultural_and_historic',
	'geographic_entities',
	'sport_league',
	'sport_team',
	'sport_or_recreation_club',
	'social_club',
	'park',
	'recreational_trail_or_path',
	'stadium_arena',
	'parking',
	'private_lodging',
	'atm'
]);

/** „Hans-Böckler-Str. 62 A, 1. OG“ → Straße und Hausnummer. */
export function zerlegeAnschrift(anschrift: string): { strasse: string; hausnummer: string } {
	const teil = anschrift.split(',')[0].replace(/\s+/g, ' ').trim();
	const m = /\d+ ?[a-z]?(?: ?[-–/] ?\d+ ?[a-z]?)?$/i.exec(teil);
	return m?.index
		? { strasse: teil.slice(0, m.index).trim(), hausnummer: m[0].replaceAll(' ', '') }
		: { strasse: teil, hausnummer: '' };
}

const FUELLWOERTER = new Set(
	'gmbh mbh gbr ohg haftungsbeschränkt inh inhaber und der die das für von deutschland germany'.split(
		' '
	)
);
const woerter = (name: string, ort: string) => {
	const alle = name
		.toLowerCase()
		.replaceAll('ß', 'ss')
		.split(/[^a-z0-9äöü]+/)
		.filter((w) => w.length > 2 && !FUELLWOERTER.has(w));
	// Der Ortsname unterscheidet nichts – außer, es bliebe sonst kein Wort übrig.
	const ohneOrt = alle.filter((w) => w !== ort.toLowerCase());
	return ohneOrt.length ? ohneOrt : alle;
};

function host(website: string): string {
	try {
		const url = new URL(/^https?:\/\//.test(website) ? website : `https://${website}`);
		return url.hostname.replace(/^www\./, '').toLowerCase();
	} catch {
		return '';
	}
}

interface Eintrag {
	name: string;
	strasse: string;
	hausnummer: string;
	website: string;
	lat: number;
	lon: number;
}

const NAHE = 150;

/** Dieselbe Firma: ähnlicher Name oder gleiche Website, dazu gleiche Adresse oder Nähe. */
function gleicheFirma(a: Eintrag, b: Eintrag, ort: string): boolean {
	const adresse =
		!!a.hausnummer &&
		a.hausnummer.toLowerCase() === b.hausnummer.toLowerCase() &&
		normalisiereStrasse(a.strasse) === normalisiereStrasse(b.strasse);
	const meter = Math.hypot(
		(a.lon - b.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180),
		(a.lat - b.lat) * 110_540
	);
	if (!adresse && !(meter <= NAHE)) return false;
	const ha = host(a.website);
	if (ha && ha === host(b.website)) return true;
	const wa = woerter(a.name, ort);
	const wb = woerter(b.name, ort);
	if (!wa.length || !wb.length) return a.name.toLowerCase() === b.name.toLowerCase();
	return wa.filter((w) => wb.includes(w)).length / Math.min(wa.length, wb.length) >= 0.5;
}

const alsEintrag = (o: OvertureOrt): Eintrag => ({
	name: (o.name ?? '').trim(),
	...zerlegeAnschrift(o.anschrift ?? ''),
	website: (o.website ?? '').trim(),
	lat: o.lat,
	lon: o.lon
});

const ausFirma = (f: Firma): Eintrag => ({
	name: f.name,
	strasse: f.strasse,
	hausnummer: f.hausnummer,
	website: f.website,
	lat: f.lat ? Number(f.lat) : Number.NaN,
	lon: f.lon ? Number(f.lon) : Number.NaN
});

/**
 * Übernommene Vorschläge haben in ergaenzungen.csv keine Koordinaten. Damit sie auf der Karte
 * stehen und einen Bezirk bekommen, kommt die Position von Overture – wenn OSM die Adresse nicht
 * kennt.
 */
export function positionenAusOverture(firmen: Firma[], orte: OvertureOrt[], ort = ''): void {
	const eintraege = orte.map(alsEintrag);
	for (const f of firmen) {
		if (f.lat || !f.hausnummer) continue;
		const treffer = eintraege.find((e) => gleicheFirma(ausFirma(f), e, ort));
		if (!treffer) continue;
		f.lat = treffer.lat.toFixed(6);
		f.lon = treffer.lon.toFixed(6);
	}
}

/**
 * Firmen aus Overture, die weder in der Liste noch in OSM stehen und nicht abgelehnt sind
 * (ergaenzungen.csv mit ausschliessen = ja). Geschlossene, Dubletten und Einträge ohne
 * Hausnummer fallen weg.
 */
export function findeVorschlaege(
	orte: OvertureOrt[],
	firmen: Firma[],
	elements: OsmElement[],
	ergaenzungen: Record<string, string>[],
	cfg: { ort: string; ausschluss_namen: string[] }
): Vorschlag[] {
	const abgelehnt = new Set(
		ergaenzungen.map((z) => vergleichsSchluessel(z.name ?? '', z.strasse, z.hausnummer))
	);
	const ausschluss = new Set(cfg.ausschluss_namen.map((n) => n.toLowerCase()));
	const bekannt: Eintrag[] = [
		...firmen.map(ausFirma),
		// auch Benanntes, das die Config ausschließt (Ämter, Vereine …), aber keine Straßen/Haltestellen
		...elements
			.filter((e) => e.tags?.name && !e.tags.highway && !e.tags.public_transport)
			.map((e) => ({
				name: e.tags?.name ?? '',
				strasse: e.tags?.['addr:street'] ?? '',
				hausnummer: e.tags?.['addr:housenumber'] ?? '',
				website: e.tags?.website ?? e.tags?.['contact:website'] ?? '',
				lat: e.lat ?? e.center?.lat ?? Number.NaN,
				lon: e.lon ?? e.center?.lon ?? Number.NaN
			}))
	];
	const gefunden: { e: Eintrag; o: OvertureOrt }[] = [];
	for (const o of [...orte].sort((a, b) => (b.bewertung ?? 0) - (a.bewertung ?? 0))) {
		const e = alsEintrag(o);
		if (!e.name || !e.hausnummer || o.status === 'permanently_closed') continue;
		if (o.bereiche?.some((b) => KEIN_BETRIEB.has(b)) || /\be\.?\s?v\.?$/i.test(e.name)) continue;
		if (/^(inhaber|inh)\b/i.test(e.name) || ausschluss.has(e.name.toLowerCase())) continue;
		if (abgelehnt.has(vergleichsSchluessel(e.name, e.strasse, e.hausnummer))) continue;
		if (bekannt.some((b) => gleicheFirma(e, b, cfg.ort))) continue;
		const doppelt = gefunden.find((g) => gleicheFirma(e, g.e, cfg.ort));
		if (doppelt) doppelt.e.website ||= e.website;
		else gefunden.push({ e, o });
	}
	return gefunden.map(({ e, o }) => ({
		...(Object.fromEntries(VORSCHLAG_FELDER.map((k) => [k, ''])) as Vorschlag),
		name: e.name,
		kategorie: o.kategorie ?? '',
		strasse: e.strasse,
		hausnummer: e.hausnummer,
		plz: o.plz ?? '',
		ort: normalisiereOrt(o.ort ?? '') || cfg.ort,
		website: e.website,
		pruefung: e.website ? 'nicht geprüft' : 'keine Website',
		bewertung: (o.bewertung ?? 0).toFixed(2).replace('.', ','),
		quelle: `Overture Maps${o.datensatz ? ` (${o.datensatz})` : ''}`,
		lat: o.lat.toFixed(6),
		lon: o.lon.toFixed(6)
	}));
}

export const BESTAETIGT: AnschriftStatus = 'Adresse bestätigt';

/**
 * Prüft, ob die Anschrift auf der Website steht – zuerst an den Straßen in `zuerst` (Lücken in
 * OSM), bis `ende` erreicht ist. Der Rest bleibt „nicht geprüft“.
 */
export async function pruefeVorschlaege(
	vorschlaege: Vorschlag[],
	zuerst: string[],
	ende: number,
	pruefe: typeof pruefeAnschrift = pruefeAnschrift
): Promise<void> {
	const vorn = new Set(zuerst.map(normalisiereStrasse));
	const rang = (v: Vorschlag) => (vorn.has(normalisiereStrasse(v.strasse)) ? 0 : 1);
	const offen = vorschlaege.filter((v) => v.website).sort((a, b) => rang(a) - rang(b));
	const robots = new RobotsCache(browserAgent());
	const arbeiter = async () => {
		while (offen.length && Date.now() < ende) {
			const v = offen.shift() as Vorschlag;
			v.pruefung = await pruefe(v.website, v.strasse, v.hausnummer, robots);
		}
	};
	await Promise.all(Array.from({ length: 8 }, arbeiter));
}

const deutsch = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });

/** Bestätigte zuerst, dann nach Straße und Hausnummer. */
export function sortiereVorschlaege(vorschlaege: Vorschlag[]): Vorschlag[] {
	const rang = (v: Vorschlag) => (v.pruefung === BESTAETIGT ? 0 : 1);
	return [...vorschlaege].sort(
		(a, b) =>
			rang(a) - rang(b) ||
			deutsch.compare(a.strasse, b.strasse) ||
			deutsch.compare(a.hausnummer, b.hausnummer)
	);
}

/** Abschnitt für den Bericht: Anzahl je Straße, die Firmen selbst stehen in vorschlaege.csv. */
export function berichtVorschlaege(vorschlaege: Vorschlag[], max = 15): string[] {
	const proStrasse = new Map<string, { name: string; alle: number; bestaetigt: number }>();
	for (const v of vorschlaege) {
		const k = normalisiereStrasse(v.strasse);
		const s = proStrasse.get(k) ?? { name: v.strasse, alle: 0, bestaetigt: 0 };
		s.alle++;
		if (v.pruefung === BESTAETIGT) s.bestaetigt++;
		proStrasse.set(k, s);
	}
	const strassen = [...proStrasse.values()].sort(
		(a, b) => b.alle - a.alle || deutsch.compare(a.name, b.name)
	);
	const bestaetigt = vorschlaege.filter((v) => v.pruefung === BESTAETIGT).length;
	const geprueft = vorschlaege.some((v) => v.pruefung !== 'nicht geprüft' && v.website);
	const rest = strassen.length - max;
	const kopf = ['', '### Vorschläge aus Overture Maps', ''];
	if (!vorschlaege.length) return [...kopf, 'Keine weiteren Firmen gefunden.'];
	return [
		...kopf,
		`**${vorschlaege.length}** mögliche Firmen, die nicht in der Liste stehen, siehe \`vorschlaege.csv\`. ${geprueft ? `Bei **${bestaetigt}** steht die Adresse auf der Website der Firma, diese stehen oben.` : 'Ihre Websites wurden nicht geprüft.'}`,
		'',
		'Bitte prüfen, die Daten können veraltet sein. Übernehmen: Zeile in `ergaenzungen.csv` kopieren. Ablehnen: Zeile kopieren und bei `ausschliessen` „ja“ eintragen.',
		'',
		...strassen
			.slice(0, max)
			.map((s) => `- ${s.name}: ${s.alle}${geprueft ? `, davon ${s.bestaetigt} bestätigt` : ''}`),
		...(rest > 0 ? ['', `… und ${rest} weitere ${rest === 1 ? 'Straße' : 'Straßen'}.`] : [])
	];
}
