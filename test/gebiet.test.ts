import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { bestimmeGebiet } from '../src/overpass.ts';
import type { Config } from '../src/typen.ts';

const cfg: Config = {
	stadt: 'Langenfeld (Rheinland)',
	stadtteile: [],
	gebiet_datei: 'gebiet.geojson',
	amenity: [],
	tourism: [],
	ausschluss_namen: [],
	ausschluss_kategorien: [],
	ort: 'Langenfeld',
	impressum: true,
	overture: false,
	titel: 'Firmenliste',
	bezirke: {},
	firmen_nach_bezirk: true,
	bezirke_abstand: 60
};

const leer = mkdtempSync(path.join(tmpdir(), 'gebiet-leer-'));
const mitDatei = mkdtempSync(path.join(tmpdir(), 'gebiet-datei-'));
writeFileSync(
	path.join(mitDatei, 'gebiet.geojson'),
	JSON.stringify({
		type: 'Feature',
		geometry: {
			type: 'Polygon',
			coordinates: [
				[
					[6.9, 51.1],
					[7, 51.1],
					[7, 51.2],
					[6.9, 51.1]
				]
			]
		}
	})
);
afterAll(() => {
	rmSync(leer, { recursive: true, force: true });
	rmSync(mitDatei, { recursive: true, force: true });
});
afterEach(() => vi.unstubAllGlobals());

const antworte = (elements: unknown[]) => {
	const fetchMock = vi.fn(async () => new Response(JSON.stringify({ elements })));
	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
};

describe('bestimmeGebiet', () => {
	it('nimmt gebiet.geojson, wenn vorhanden, ohne Overpass zu fragen', async () => {
		const fetchMock = antworte([]);
		const g = await bestimmeGebiet({ ...cfg, stadtteile: ['Richrath'] }, mitDatei);
		expect(g.filter).toEqual([
			'(poly:"51.100000 6.900000 51.100000 7.000000 51.200000 7.000000 51.100000 6.900000")'
		]);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('nimmt die ganze Stadt, wenn keine Stadtteile gesetzt sind', async () => {
		antworte([{ type: 'area', id: 3600000001 }]);
		const g = await bestimmeGebiet(cfg, leer);
		expect(g.beschreibung).toBe('ganze Stadt: Langenfeld (Rheinland)');
		expect(g.vorspann).toContain('area["name"="Langenfeld (Rheinland)"]');
	});

	it('bricht ab, wenn es die Stadt in OSM nicht gibt', async () => {
		antworte([]);
		await expect(bestimmeGebiet(cfg, leer)).rejects.toThrow(/nicht in OSM gefunden/);
	});

	it('nennt fehlende Stadtteil-Grenzen und den Ausweg gebiet.geojson', async () => {
		antworte([{ type: 'relation', id: 1, tags: { name: 'Richrath' } }]);
		await expect(
			bestimmeGebiet({ ...cfg, stadtteile: ['Richrath', 'Wiescheid'] }, leer)
		).rejects.toThrow(/Wiescheid[\s\S]*gebiet\.geojson/);
	});

	it('nutzt gefundene Stadtteil-Grenzen', async () => {
		antworte([
			{ type: 'relation', id: 1, tags: { name: 'Richrath' } },
			{ type: 'relation', id: 2, tags: { name: 'Wiescheid' } }
		]);
		const g = await bestimmeGebiet({ ...cfg, stadtteile: ['Richrath', 'Wiescheid'] }, leer);
		expect(g.beschreibung).toBe('OSM-Grenzen: Richrath, Wiescheid');
		expect(g.vorspann).toContain('map_to_area->.gebiet');
	});
});
