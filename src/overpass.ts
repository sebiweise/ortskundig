import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { userAgent } from './agent.ts';
import { BETRIEB_GEBAEUDE, BETRIEB_SCHLUESSEL } from './firmen.ts';
import type { Config, OsmElement } from './typen.ts';

const ENDPOINTS = [
	'https://overpass-api.de/api/interpreter',
	'https://overpass.private.coffee/api/interpreter',
	'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
];

export interface OverpassAntwort {
	elements: OsmElement[];
}

export interface OverpassOptionen {
	/** Wartezeit zwischen den Runden (ms); in Tests 0. */
	pauseMs?: number;
}

const warte = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Fragt Overpass ab; bei Fehlern der Reihe nach die anderen Server, bis zu drei Runden.
 * - HTTP 400: Fehler in der Abfrage selbst, Wiederholen hilft nicht → sofort abbrechen.
 * - HTTP 429: Server ausgelastet → `Retry-After` abwarten (höchstens 2 min), dann weiter.
 * - `remark` mit Fehler (z. B. Zeitlimit): Overpass antwortet dann trotzdem mit 200 und
 *   einer unvollständigen Liste. Die darf nie als Ergebnis durchgehen.
 */
export async function overpass(
	query: string,
	{ pauseMs = 20_000 }: OverpassOptionen = {}
): Promise<OverpassAntwort> {
	let letzterFehler = '';
	for (let runde = 0; runde < 3; runde++) {
		for (const url of ENDPOINTS) {
			let res: Response;
			try {
				res = await fetch(url, {
					method: 'POST',
					headers: {
						'User-Agent': userAgent(),
						'Content-Type': 'application/x-www-form-urlencoded'
					},
					body: new URLSearchParams({ data: query }),
					signal: AbortSignal.timeout(240_000)
				});
			} catch (e) {
				letzterFehler = `${url}: ${(e as Error).message}`;
				console.error(`  Overpass-Fehler ${letzterFehler}`);
				continue;
			}
			if (res.status === 400) {
				const text = (await res.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
				throw new Error(`Overpass lehnt die Abfrage ab (HTTP 400): ${text.slice(0, 500)}`);
			}
			try {
				if (res.status === 429) {
					const sekunden = Math.min(Number(res.headers.get('retry-after')) || 30, 120);
					await warte(pauseMs ? sekunden * 1000 : 0);
					throw new Error('HTTP 429 (ausgelastet)');
				}
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				const json = (await res.json()) as OverpassAntwort & { remark?: string };
				if (!Array.isArray(json.elements)) throw new Error('Antwort ohne elements');
				if (json.remark && /error|timed out|out of memory/i.test(json.remark)) {
					throw new Error(`unvollständige Antwort: ${json.remark}`);
				}
				return json;
			} catch (e) {
				letzterFehler = `${url}: ${(e as Error).message}`;
				console.error(`  Overpass-Fehler ${letzterFehler}`);
			}
		}
		if (runde < 2) await warte(pauseMs * (runde + 1));
	}
	throw new Error(`Overpass nicht erreichbar. Letzter Fehler: ${letzterFehler}`);
}

type Ring = [number, number][];

/** GeoJSON-Polygone → Overpass-poly-Strings ("lat lon lat lon …"), nur Außenringe. */
export function polysAusGeojson(geojson: unknown): string[] {
	const gj = geojson as { features?: { geometry: unknown }[]; geometry?: unknown };
	const geometrien = gj.features ? gj.features.map((f) => f.geometry) : [gj.geometry ?? gj];
	const ringe: Ring[] = [];
	for (const g of geometrien as { type: string; coordinates: unknown }[]) {
		if (g?.type === 'Polygon') ringe.push((g.coordinates as Ring[])[0]);
		else if (g?.type === 'MultiPolygon')
			ringe.push(...(g.coordinates as Ring[][]).map((p) => p[0]));
	}
	return ringe.map((ring) =>
		ring.map(([lon, lat]) => `${lat.toFixed(6)} ${lon.toFixed(6)}`).join(' ')
	);
}

export interface Gebiet {
	vorspann: string;
	filter: string[];
	beschreibung: string;
}

/** Bestimmt das Abfragegebiet: gebiet.geojson, sonst Stadtteil-Grenzen, sonst ganze Stadt. */
export async function bestimmeGebiet(cfg: Config, root: string): Promise<Gebiet> {
	const datei = path.join(root, cfg.gebiet_datei || 'gebiet.geojson');
	if (existsSync(datei)) {
		const polys = polysAusGeojson(JSON.parse(readFileSync(datei, 'utf8')));
		if (polys.length === 0) throw new Error(`${datei} enthält kein Polygon.`);
		return {
			vorspann: '',
			filter: polys.map((p) => `(poly:"${p}")`),
			beschreibung: `eigenes Gebiet aus ${path.basename(datei)} (${polys.length} Polygon(e))`
		};
	}

	const stadt = `area["name"="${cfg.stadt}"]["boundary"="administrative"]`;
	if (!cfg.stadtteile.length) {
		const vorspann = `${stadt}->.gebiet;\n`;
		const test = await overpass(`[out:json][timeout:60];\n${vorspann}.gebiet out ids;`);
		if (!test.elements.length)
			throw new Error(
				`Stadtgrenze "${cfg.stadt}" nicht in OSM gefunden – Namen in der Config prüfen.`
			);
		return { vorspann, filter: ['(area.gebiet)'], beschreibung: `ganze Stadt: ${cfg.stadt}` };
	}

	let vorspann = `${stadt}->.stadt;\nrel(area.stadt)["boundary"]["name"~"^(${cfg.stadtteile.join('|')})$"]->.teile;\n`;
	const test = await overpass(`[out:json][timeout:60];\n${vorspann}.teile out tags;`);
	const gefunden = new Set(test.elements.map((e) => e.tags?.name ?? ''));
	const fehlend = cfg.stadtteile.filter((n) => !gefunden.has(n));
	if (fehlend.length) {
		throw new Error(
			`Keine OSM-Grenzen gefunden für: ${fehlend.join(', ')}\n→ Gebiet auf https://geojson.io zeichnen und als gebiet.geojson ins Repo legen.`
		);
	}
	vorspann += '.teile map_to_area->.gebiet;\n';
	return {
		vorspann,
		filter: ['(area.gebiet)'],
		beschreibung: `OSM-Grenzen: ${[...gefunden].sort().join(', ')}`
	};
}

/** Betriebe im Gebiet plus (in einem zweiten Block) alle unbenannten Hausadressen. */
export function baueQuery(cfg: Config, gebiet: Gebiet): string {
	const amenity = cfg.amenity.join('|');
	const tourism = cfg.tourism.join('|');
	const betriebe = gebiet.filter.flatMap((f) => [
		`  nwr["name"][~"^(${BETRIEB_SCHLUESSEL.join('|')})$"~"."]${f};`,
		`  nwr["name"]["building"~"^(${BETRIEB_GEBAEUDE.join('|')})$"]${f};`,
		`  nwr["name"]["amenity"~"^(${amenity})$"]${f};`,
		`  nwr["name"]["tourism"~"^(${tourism})$"]${f};`
	]);
	const adressen = gebiet.filter.map(
		(f) => `  nwr["addr:street"]["addr:housenumber"][!"name"]${f};`
	);
	return [
		'[out:json][timeout:240];',
		gebiet.vorspann.trimEnd(),
		'(',
		...betriebe,
		');',
		'out center tags;',
		'(',
		...adressen,
		');',
		'out center tags;'
	]
		.filter(Boolean)
		.join('\n');
}
