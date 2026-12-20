import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
	type Feature,
	featureZuElement,
	imGebiet,
	strassenAus,
	ladeAuszug,
	leseGeojsonSeq,
	mittelpunkt,
	waehleGebiet
} from '../src/geofabrik.ts';

const quadrat = (x: number, y: number, g: number) => ({
	type: 'Polygon',
	coordinates: [
		[
			[x, y],
			[x + g, y],
			[x + g, y + g],
			[x, y + g],
			[x, y]
		]
	]
});
const grenze = (name: string, admin_level: string, geometry: object): Feature => ({
	type: 'Feature',
	geometry: geometry as Feature['geometry'],
	properties: { '@type': 'relation', '@id': 1, name, boundary: 'administrative', admin_level }
});

describe('leseGeojsonSeq', () => {
	it('liest Zeilen mit und ohne Record-Separator', () => {
		const rs = String.fromCharCode(0x1e);
		const text = `${rs}{"type":"Feature","geometry":null,"properties":{"a":1}}\n{"type":"Feature","geometry":null,"properties":{"a":2}}\n\n`;
		expect(leseGeojsonSeq(text).map((f) => f.properties?.a)).toEqual([1, 2]);
	});
});

describe('featureZuElement', () => {
	it('macht aus Punkten Knoten und aus Flächen Elemente mit Mittelpunkt', () => {
		expect(
			featureZuElement({
				type: 'Feature',
				geometry: { type: 'Point', coordinates: [6.9, 51.1] },
				properties: { '@type': 'node', '@id': 42, name: 'Bäckerei', shop: 'bakery', level: 0 }
			})
		).toEqual({
			type: 'node',
			id: 42,
			lat: 51.1,
			lon: 6.9,
			tags: { name: 'Bäckerei', shop: 'bakery', level: '0' }
		});
		expect(
			featureZuElement({
				type: 'Feature',
				geometry: quadrat(6, 51, 2) as Feature['geometry'],
				properties: { '@type': 'way', '@id': 7, name: 'Autohaus', shop: 'car' }
			})
		).toEqual({
			type: 'way',
			id: 7,
			center: { lat: 52, lon: 7 },
			tags: { name: 'Autohaus', shop: 'car' }
		});
	});

	it('überspringt Features ohne Typ oder Geometrie', () => {
		expect(
			featureZuElement({
				type: 'Feature',
				geometry: null,
				properties: { '@type': 'node', '@id': 1 }
			})
		).toBeUndefined();
		expect(
			featureZuElement({
				type: 'Feature',
				geometry: { type: 'Point', coordinates: [1, 2] },
				properties: { name: 'x' }
			})
		).toBeUndefined();
	});
});

describe('mittelpunkt und imGebiet', () => {
	it('berechnet den Mittelpunkt ohne den doppelten Schlusspunkt', () => {
		expect(mittelpunkt(quadrat(0, 0, 4) as Feature['geometry'])).toEqual([2, 2]);
	});

	it('prüft Punkte in Polygon und MultiPolygon', () => {
		const multi = {
			type: 'MultiPolygon',
			coordinates: [quadrat(0, 0, 1).coordinates, quadrat(5, 5, 1).coordinates]
		};
		expect(imGebiet([0.5, 0.5], multi)).toBe(true);
		expect(imGebiet([5.5, 5.5], multi)).toBe(true);
		expect(imGebiet([3, 3], multi)).toBe(false);
	});
});

describe('waehleGebiet', () => {
	const grenzen = [
		grenze('Langenfeld (Rheinland)', '6', quadrat(6, 51, 4)), // gleichnamiger Kreis o. Ä.
		grenze('Langenfeld (Rheinland)', '8', quadrat(6.9, 51.1, 1)),
		grenze('Richrath', '10', quadrat(6.9, 51.1, 0.3)),
		grenze('Wiescheid', '10', quadrat(9, 53, 0.3)), // gleichnamig, aber außerhalb der Stadt
		grenze('Wiescheid', '10', quadrat(7.5 - 0.4, 51.1, 0.3))
	];

	it('nimmt die Gemeinde-Ebene, wenn der Name mehrfach vorkommt', () => {
		const { gebiet, beschreibung } = waehleGebiet(grenzen, {
			stadt: 'Langenfeld (Rheinland)',
			stadtteile: []
		});
		expect(beschreibung).toBe('ganze Stadt: Langenfeld (Rheinland)');
		expect(imGebiet([7.5, 51.5], gebiet.geometry)).toBe(true);
		expect(imGebiet([6.5, 51.5], gebiet.geometry)).toBe(false);
	});

	it('nimmt nur Stadtteile innerhalb der Stadt', () => {
		const { gebiet } = waehleGebiet(grenzen, {
			stadt: 'Langenfeld (Rheinland)',
			stadtteile: ['Richrath', 'Wiescheid']
		});
		expect(gebiet.geometry?.type).toBe('MultiPolygon');
		expect(imGebiet([6.95, 51.15], gebiet.geometry)).toBe(true); // Richrath
		expect(imGebiet([7.2, 51.2], gebiet.geometry)).toBe(true); // Wiescheid in der Stadt
		expect(imGebiet([9.1, 53.1], gebiet.geometry)).toBe(false); // Wiescheid woanders
	});

	it('meldet fehlende Stadt und Stadtteile verständlich', () => {
		expect(() => waehleGebiet(grenzen, { stadt: 'Monheim', stadtteile: [] })).toThrow(
			/Monheim.*nicht im Geofabrik-Auszug/
		);
		expect(() =>
			waehleGebiet(grenzen, { stadt: 'Langenfeld (Rheinland)', stadtteile: ['Reusrath'] })
		).toThrow(/Reusrath[\s\S]*gebiet\.geojson/);
	});
});

describe('ladeAuszug', () => {
	const dir = mkdtempSync(path.join(tmpdir(), 'geofabrik-'));
	afterAll(() => rmSync(dir, { recursive: true, force: true }));
	afterEach(() => vi.unstubAllGlobals());
	const inhalt = 'pbf-daten';
	const md5 = createHash('md5').update(inhalt).digest('hex');

	const stub = (md5Text: string, status = 200) =>
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) =>
				url.endsWith('.md5')
					? new Response(`${md5Text}  bremen-latest.osm.pbf\n`, { status })
					: new Response(inhalt)
			)
		);

	it('lädt die Datei und prüft die MD5-Summe', async () => {
		stub(md5);
		const ziel = path.join(dir, 'a.pbf');
		await ladeAuszug('europe/germany/bremen', ziel);
		expect(readFileSync(ziel, 'utf8')).toBe(inhalt);
	});

	it('bricht bei falscher MD5-Summe ab', async () => {
		stub('0'.repeat(32));
		await expect(ladeAuszug('europe/germany/bremen', path.join(dir, 'b.pbf'), [0])).rejects.toThrow(
			/MD5 stimmt nicht/
		);
	});

	it('meldet unbekannte Auszüge', async () => {
		stub('', 404);
		await expect(
			ladeAuszug('europe/germany/gibtsnicht', path.join(dir, 'c.pbf'), [0])
		).rejects.toThrow(/nicht gefunden/);
	});
});

describe('Wiederholen', () => {
	it('versucht es nach vorübergehenden Fehlern erneut', async () => {
		const { mitWiederholung } = await import('../src/geofabrik.ts');
		const pausen: number[] = [];
		let n = 0;
		const ergebnis = await mitWiederholung(
			async () => {
				if (++n < 3) throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
				return 'ok';
			},
			[1, 2],
			async (ms) => {
				pausen.push(ms);
			}
		);
		expect(ergebnis).toBe('ok');
		expect(pausen).toEqual([1, 2]);
	});

	it('gibt nach dem letzten Versuch auf und nennt die Ursache', async () => {
		const { fehlerText, mitWiederholung } = await import('../src/geofabrik.ts');
		const fehler = new TypeError('fetch failed', { cause: { code: 'ETIMEDOUT' } });
		await expect(
			mitWiederholung(
				async () => {
					throw fehler;
				},
				[1],
				async () => {}
			)
		).rejects.toBe(fehler);
		expect(fehlerText(fehler)).toBe('fetch failed (ETIMEDOUT)');
	});
});

describe('strassenAus', () => {
	it('liest benannte Straßen als Linien, auch mit Doppelnamen', () => {
		const linie = (
			name: string | null,
			highway: string | null,
			coordinates: number[][]
		): Feature => ({
			type: 'Feature',
			properties: { name, highway },
			geometry: { type: 'LineString', coordinates }
		});
		const { linien, namen } = strassenAus([
			linie('Bonner Straße / Ohligser Straße', 'secondary', [
				[7, 51],
				[7.01, 51]
			]),
			linie('Bonner Straße', 'secondary', [
				[7.01, 51],
				[7.02, 51]
			]),
			linie('Rhein', null, [
				[6, 51],
				[6.1, 51]
			]),
			linie(null, 'service', [
				[6, 51],
				[6.1, 51]
			])
		]);
		expect(namen.sort()).toEqual(['Bonner Straße', 'Ohligser Straße']);
		expect(linien.get('bonnerstrasse')).toHaveLength(2);
		expect(linien.get('ohligserstrasse')).toHaveLength(1);
		expect(linien.has('rhein')).toBe(false);
	});
});
