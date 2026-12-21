/**
 * OSM-Daten aus einem Geofabrik-Auszug statt von Overpass: Download der .osm.pbf
 * (mit MD5-Prüfung), Zuschnitt aufs Gebiet und Export mit osmium-tool. Unabhängig von
 * überlasteten Overpass-Servern und ohne Zeitlimit.
 *
 * Ablauf mit osmium:
 *   1. Gebiet bestimmen: gebiet.geojson, sonst Grenzen (boundary=administrative) aus dem Auszug
 *   2. osmium extract -p gebiet  → nur das Gebiet
 *   3. osmium tags-filter        → nur Objekte mit Name oder Hausnummer, dazu Gewerbegebäude
 *   4. osmium export geojsonseq  → Features, die hier zu OsmElement werden
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createWriteStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import type { ReadableStream as WebStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';
import { userAgent } from './agent.ts';
import { normalisiereStrasse, type OsmStrassen, type Punkt } from './bezirke.ts';
import { BETRIEB_GEBAEUDE } from './firmen.ts';
import { type Gewerbegebaeude, gewerbegebaeudeAus } from './luecken.ts';
import type { Config, OsmElement } from './typen.ts';

export const GEOFABRIK = 'https://download.geofabrik.de';

type Position = [number, number];
type Ring = Position[];
export interface Geometrie {
	type: string;
	coordinates: unknown;
}
export interface Feature {
	type: 'Feature';
	geometry: Geometrie | null;
	properties: Record<string, string | number | null> | null;
}

/** Lädt `<auszug>-latest.osm.pbf` und prüft die MD5-Summe, die Geofabrik daneben ablegt. */
/** Fehler, bei dem ein neuer Versuch nichts bringt (z. B. Auszug gibt es nicht). */
class EndgueltigerFehler extends Error {}

/** Netzwerkfehler lesbar machen: „fetch failed“ verschweigt die eigentliche Ursache. */
export function fehlerText(e: unknown): string {
	const err = e as Error & { cause?: { code?: string; message?: string } };
	const ursache = err.cause?.code ?? err.cause?.message;
	return ursache ? `${err.message} (${ursache})` : err.message;
}

/**
 * Wiederholt bei vorübergehenden Fehlern (Verbindungsabbruch, Zeitüberschreitung, HTTP 5xx,
 * falsche Prüfsumme) mit Pause; bei endgültigen Fehlern sofort Schluss.
 */
export async function mitWiederholung<T>(
	aufgabe: () => Promise<T>,
	pausen: number[] = [15_000, 60_000],
	warte: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))
): Promise<T> {
	for (let versuch = 0; ; versuch++) {
		try {
			return await aufgabe();
		} catch (e) {
			if (e instanceof EndgueltigerFehler || versuch >= pausen.length) throw e;
			console.log(`  Geofabrik: ${fehlerText(e)} – neuer Versuch in ${pausen[versuch] / 1000} s`);
			await warte(pausen[versuch]);
		}
	}
}

export async function ladeAuszug(auszug: string, ziel: string, pausen?: number[]): Promise<void> {
	await mitWiederholung(() => ladeAuszugEinmal(auszug, ziel), pausen);
}

async function ladeAuszugEinmal(auszug: string, ziel: string): Promise<void> {
	const url = `${GEOFABRIK}/${auszug}-latest.osm.pbf`;
	const kopf = { 'User-Agent': userAgent() };
	const md5Antwort = await fetch(`${url}.md5`, {
		headers: kopf,
		signal: AbortSignal.timeout(30_000)
	});
	if (md5Antwort.status === 404) {
		throw new EndgueltigerFehler(
			`Geofabrik-Auszug „${auszug}“ nicht gefunden (HTTP ${md5Antwort.status}): ${url}`
		);
	}
	if (!md5Antwort.ok)
		throw new Error(`Prüfsumme nicht abrufbar (HTTP ${md5Antwort.status}): ${url}.md5`);
	const erwartet = (await md5Antwort.text()).trim().split(/\s+/)[0];

	const res = await fetch(url, { headers: kopf, signal: AbortSignal.timeout(15 * 60_000) });
	if (!res.ok || !res.body) throw new Error(`Download fehlgeschlagen (HTTP ${res.status}): ${url}`);
	const hash = createHash('md5');
	await pipeline(
		Readable.fromWeb(res.body as WebStream),
		new Transform({
			transform(chunk: Buffer, _enc, weiter) {
				hash.update(chunk);
				weiter(null, chunk);
			}
		}),
		createWriteStream(ziel)
	);
	const ist = hash.digest('hex');
	if (ist !== erwartet) throw new Error(`MD5 stimmt nicht (${ist} statt ${erwartet}): ${url}`);
}

function osmium(args: string[]): void {
	try {
		execFileSync('osmium', [...args, '--overwrite', '--no-progress'], {
			stdio: ['ignore', 'ignore', 'pipe']
		});
	} catch (e) {
		const err = e as NodeJS.ErrnoException & { stderr?: Buffer };
		if (err.code === 'ENOENT') {
			throw new Error('osmium-tool fehlt (z. B. „sudo apt-get install osmium-tool“).', {
				cause: e
			});
		}
		throw new Error(
			`osmium ${args[0]} fehlgeschlagen: ${err.stderr?.toString().trim() ?? err.message}`,
			{
				cause: e
			}
		);
	}
}

const RS = String.fromCharCode(0x1e);

/** GeoJSON-Text-Sequenz (RFC 8142, eine Zeile pro Feature, optional mit RS-Zeichen). */
export function leseGeojsonSeq(text: string): Feature[] {
	return text
		.split('\n')
		.map((z) => (z.startsWith(RS) ? z.slice(1) : z).trim())
		.filter(Boolean)
		.map((z) => JSON.parse(z) as Feature);
}

export function ringe(g: Geometrie | null): Ring[] {
	if (g?.type === 'Polygon') return [(g.coordinates as Ring[])[0]];
	if (g?.type === 'MultiPolygon') return (g.coordinates as Ring[][]).map((p) => p[0]);
	return [];
}

/** Mittelpunkt: Punkt selbst, bei Flächen der Schwerpunkt der Eckpunkte des größten Rings. */
export function mittelpunkt(g: Geometrie | null): Position | undefined {
	if (!g) return undefined;
	if (g.type === 'Point') return g.coordinates as Position;
	if (g.type === 'LineString') {
		const linie = g.coordinates as Ring;
		return linie[Math.floor(linie.length / 2)];
	}
	const ring = ringe(g).sort((a, b) => b.length - a.length)[0];
	if (!ring?.length) return undefined;
	const punkte =
		ring.length > 1 && ring[0].join() === ring.at(-1)?.join() ? ring.slice(0, -1) : ring;
	const summe = punkte.reduce(([x, y], [px, py]) => [x + px, y + py], [0, 0]);
	return [summe[0] / punkte.length, summe[1] / punkte.length];
}

/** Ray-Casting über alle Außenringe. */
export function imGebiet([lon, lat]: Position, g: Geometrie | null): boolean {
	return ringe(g).some((ring) => {
		let drin = false;
		for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
			const [xi, yi] = ring[i];
			const [xj, yj] = ring[j];
			if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) drin = !drin;
		}
		return drin;
	});
}

/** osmium-Feature → dasselbe Format wie eine Overpass-Antwort (`out center tags`). */
export function featureZuElement(f: Feature): OsmElement | undefined {
	const p = f.properties ?? {};
	const typ = p['@type'];
	const id = Number(p['@id']);
	if ((typ !== 'node' && typ !== 'way' && typ !== 'relation') || !Number.isFinite(id))
		return undefined;
	const pos = mittelpunkt(f.geometry);
	if (!pos) return undefined;
	const tags = Object.fromEntries(
		Object.entries(p)
			.filter(([k, v]) => !k.startsWith('@') && v !== null && v !== undefined)
			.map(([k, v]) => [k, String(v)])
	);
	return typ === 'node'
		? { type: typ, id, lat: pos[1], lon: pos[0], tags }
		: { type: typ, id, center: { lat: pos[1], lon: pos[0] }, tags };
}

/**
 * Benannte Straßen (highway=* mit name) als Linien – für die Prüfung der Bezirkskarte.
 * „Bonner Straße / Ohligser Straße“ zählt für beide Namen.
 */
export function strassenAus(features: Feature[]): { linien: OsmStrassen; namen: string[] } {
	const linien: OsmStrassen = new Map();
	const namen = new Set<string>();
	for (const f of features) {
		const p = f.properties ?? {};
		if (!p.highway || typeof p.name !== 'string') continue;
		const g = f.geometry;
		const teile =
			g?.type === 'LineString'
				? [g.coordinates as Punkt[]]
				: g?.type === 'MultiLineString'
					? (g.coordinates as Punkt[][])
					: [];
		if (!teile.length) continue;
		for (const name of p.name.split(/\s+\/\s+/)) {
			namen.add(name);
			const n = normalisiereStrasse(name);
			linien.set(n, [...(linien.get(n) ?? []), ...teile]);
		}
	}
	return { linien, namen: [...namen] };
}

/** Polygone mehrerer Features zu einem MultiPolygon-Feature (osmium extract nimmt nur eins). */
function alsMultiPolygon(features: Feature[]): Feature {
	const polygone = features.flatMap((f) =>
		f.geometry?.type === 'Polygon'
			? [f.geometry.coordinates as Ring[]]
			: f.geometry?.type === 'MultiPolygon'
				? (f.geometry.coordinates as Ring[][])
				: []
	);
	return {
		type: 'Feature',
		geometry: { type: 'MultiPolygon', coordinates: polygone },
		properties: {}
	};
}

/**
 * Sucht Stadt (und optional Stadtteile) unter den Verwaltungsgrenzen des Auszugs.
 * Bei mehreren Treffern für den Stadtnamen gewinnt die Gemeinde-Ebene (admin_level 8).
 */
export function waehleGebiet(
	grenzen: Feature[],
	cfg: Pick<Config, 'stadt' | 'stadtteile'>
): { gebiet: Feature; beschreibung: string } {
	const name = (f: Feature) => String(f.properties?.name ?? '');
	const ebene = (f: Feature) => Number(f.properties?.admin_level ?? 99);
	const flaechen = grenzen.filter((f) => ringe(f.geometry).length);
	const staedte = flaechen
		.filter((f) => name(f) === cfg.stadt)
		.sort((a, b) => Math.abs(ebene(a) - 8) - Math.abs(ebene(b) - 8));
	const stadt = staedte[0];
	if (!stadt) {
		throw new Error(
			`Stadtgrenze „${cfg.stadt}“ nicht im Geofabrik-Auszug gefunden – Namen (wie in OSM) und Auszug in der Config prüfen.`
		);
	}
	if (!cfg.stadtteile.length)
		return { gebiet: alsMultiPolygon([stadt]), beschreibung: `ganze Stadt: ${cfg.stadt}` };

	const teile = cfg.stadtteile.map((teil) =>
		flaechen.find((f) => {
			const m = mittelpunkt(f.geometry);
			return name(f) === teil && f !== stadt && m !== undefined && imGebiet(m, stadt.geometry);
		})
	);
	const fehlend = cfg.stadtteile.filter((_, i) => !teile[i]);
	if (fehlend.length) {
		throw new Error(
			`Keine OSM-Grenzen gefunden für: ${fehlend.join(', ')}\n→ Gebiet auf https://geojson.io zeichnen und als gebiet.geojson ablegen.`
		);
	}
	return {
		gebiet: alsMultiPolygon(teile as Feature[]),
		beschreibung: `OSM-Grenzen: ${cfg.stadtteile.join(', ')}`
	};
}

/** Lädt den Auszug, schneidet ihn aufs Gebiet zu und liefert die Elemente wie Overpass. */
export async function osmAusGeofabrik(
	cfg: Config,
	verzeichnis: string,
	arbeitsordner: string
): Promise<{
	elements: OsmElement[];
	beschreibung: string;
	strassen: { linien: OsmStrassen; namen: string[] };
	gewerbegebaeude: Gewerbegebaeude[];
	gebiet: Geometrie;
}> {
	const datei = (n: string) => path.join(arbeitsordner, n);
	const auszug = cfg.geofabrik as string;
	console.log(`Lade Geofabrik-Auszug ${auszug} …`);
	await ladeAuszug(auszug, datei('auszug.osm.pbf'));

	let gebiet: Feature;
	let beschreibung: string;
	const eigeneDatei = path.join(verzeichnis, cfg.gebiet_datei);
	if (existsSync(eigeneDatei)) {
		const gj = JSON.parse(readFileSync(eigeneDatei, 'utf8')) as { features?: Feature[] } & Feature;
		gebiet = alsMultiPolygon(gj.features ?? [gj]);
		if (!(gebiet.geometry?.coordinates as unknown[]).length)
			throw new Error(`${eigeneDatei} enthält kein Polygon.`);
		beschreibung = `eigenes Gebiet aus ${cfg.gebiet_datei}`;
	} else {
		osmium([
			'tags-filter',
			datei('auszug.osm.pbf'),
			'r/boundary=administrative',
			'-o',
			datei('grenzen.osm.pbf')
		]);
		osmium([
			'export',
			datei('grenzen.osm.pbf'),
			'-f',
			'geojsonseq',
			'--geometry-types=polygon',
			'-a',
			'type,id',
			'-o',
			datei('grenzen.geojsonseq')
		]);
		({ gebiet, beschreibung } = waehleGebiet(
			leseGeojsonSeq(readFileSync(datei('grenzen.geojsonseq'), 'utf8')),
			cfg
		));
	}
	writeFileSync(datei('gebiet.geojson'), JSON.stringify(gebiet));

	osmium([
		'extract',
		'-p',
		datei('gebiet.geojson'),
		'-s',
		'smart',
		datei('auszug.osm.pbf'),
		'-o',
		datei('gebiet.osm.pbf')
	]);
	osmium([
		'tags-filter',
		datei('gebiet.osm.pbf'),
		'nwr/name',
		'nwr/addr:housenumber',
		`wr/building=${BETRIEB_GEBAEUDE.join(',')}`,
		'-o',
		datei('gefiltert.osm.pbf')
	]);
	osmium([
		'export',
		datei('gefiltert.osm.pbf'),
		'-f',
		'geojsonseq',
		'-a',
		'type,id',
		'-o',
		datei('objekte.geojsonseq')
	]);

	const objekte = leseGeojsonSeq(readFileSync(datei('objekte.geojsonseq'), 'utf8'));
	const elements = objekte
		// Gewerbegebäude ohne Name und Hausnummer dienen nur der Suche nach Lücken.
		.filter((f) => f.properties?.name || f.properties?.['addr:housenumber'])
		.map(featureZuElement)
		.filter((e): e is OsmElement => e !== undefined)
		// „smart“ übernimmt Gebäude und Flächen am Rand vollständig; ihr Mittelpunkt muss im Gebiet liegen.
		.filter((e) => {
			const lon = e.lon ?? e.center?.lon;
			const lat = e.lat ?? e.center?.lat;
			return lon !== undefined && lat !== undefined && imGebiet([lon, lat], gebiet.geometry);
		});
	return {
		elements,
		beschreibung: `${beschreibung} (Geofabrik ${auszug})`,
		strassen: strassenAus(objekte),
		gebiet: gebiet.geometry as Geometrie,
		gewerbegebaeude: gewerbegebaeudeAus(
			objekte.filter((f) => {
				const mitte = mittelpunkt(f.geometry);
				return mitte !== undefined && imGebiet(mitte, gebiet.geometry);
			})
		)
	};
}
