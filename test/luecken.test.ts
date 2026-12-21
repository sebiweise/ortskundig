import { describe, expect, it } from 'vitest';
import { normalisiereStrasse, type Punkt } from '../src/bezirke.ts';
import { berichtLuecken, findeLuecken, gewerbegebaeudeAus } from '../src/luecken.ts';
import { leereFirma, type OsmElement } from '../src/typen.ts';

// 0,0001° ≈ 11 m nach Norden bzw. 7 m nach Osten
const ring = (x: number, y: number): Punkt[] => [
	[x, y],
	[x + 0.0003, y],
	[x + 0.0003, y + 0.0002],
	[x, y + 0.0002],
	[x, y]
];
const haus = (x: number, y: number, tags: Record<string, string> = {}) => ({
	geometry: { type: 'Polygon', coordinates: [ring(x, y)] },
	properties: { building: 'industrial', ...tags }
});
const linie = (y: number): Punkt[] => [
	[7, y],
	[7.02, y]
];
const strassen = {
	namen: ['Siemensstraße', 'Röntgenstraße'],
	linien: new Map([
		[normalisiereStrasse('Siemensstraße'), [linie(51)]],
		[normalisiereStrasse('Röntgenstraße'), [linie(51.01)]]
	])
};
const punkt = (lon: number, lat: number, tags: Record<string, string>): OsmElement => ({
	type: 'node',
	id: 1,
	lon,
	lat,
	tags
});
const reihe = [7.001, 7.003, 7.005, 7.007].map((x) => haus(x, 51.0002));

describe('gewerbegebaeudeAus', () => {
	it('nimmt nur unbenannte Gewerbegebäude mit Fläche', () => {
		const gebaeude = gewerbegebaeudeAus([
			haus(7, 51, { 'addr:street': 'Siemensstraße', 'addr:housenumber': '4' }),
			haus(7, 51, { name: 'V+V' }),
			haus(7, 51, { building: 'house' }),
			{ geometry: { type: 'Point', coordinates: [7, 51] }, properties: { building: 'office' } },
			{
				geometry: { type: 'MultiPolygon', coordinates: [[ring(7, 51)]] },
				properties: { building: 'warehouse' }
			}
		]);
		expect(gebaeude.map((g) => [g.strasse, g.hausnummer])).toEqual([
			['Siemensstraße', '4'],
			['', '']
		]);
	});
});

describe('findeLuecken', () => {
	it('ordnet Gebäude ohne Adresse der nächsten Straße zu, größte Lücke zuerst', () => {
		const gebaeude = gewerbegebaeudeAus([
			...[7.001, 7.003, 7.005].map((x) => haus(x, 51.0102)),
			...reihe,
			haus(7.01, 51.005) // über 150 m von jeder Straße
		]);
		expect(findeLuecken(gebaeude, [], [], strassen).map((l) => [l.strasse, l.gebaeude])).toEqual([
			['Siemensstraße', 4],
			['Röntgenstraße', 3]
		]);
	});

	it('zählt Gebäude mit bekanntem Betrieb nicht, Bushaltestellen belegen nichts', () => {
		const gebaeude = gewerbegebaeudeAus(reihe);
		const halle = punkt(7.0011, 51.0003, { name: 'Muster GmbH', office: 'company' });
		const daneben = punkt(7.0031, 51.00045, { name: 'Amt', office: 'government' });
		const bus = punkt(7.0051, 51.0003, { name: 'Siemensstraße', public_transport: 'platform' });
		expect(findeLuecken(gebaeude, [bus], [], strassen)[0].gebaeude).toBe(4);
		expect(findeLuecken(gebaeude, [halle], [], strassen)[0].gebaeude).toBe(3);
		expect(findeLuecken(gebaeude, [halle, daneben], [], strassen)).toEqual([]);
	});

	it('erkennt Firmen aus ergaenzungen.csv an der Adresse', () => {
		const nummern = ['10', '2', '4a', '6'];
		const gebaeude = gewerbegebaeudeAus(
			nummern.map((nr, i) =>
				haus(7.001 + i * 0.002, 51.0002, {
					'addr:street': 'Siemensstraße',
					'addr:housenumber': nr
				})
			)
		);
		const firma = { ...leereFirma(), name: 'Neu', strasse: 'Siemensstr.', hausnummer: '4 A' };
		expect(findeLuecken(gebaeude, [], [firma], strassen)[0].hausnummern).toEqual(['2', '6', '10']);
	});
});

describe('berichtLuecken', () => {
	it('schreibt eine Checkliste und kürzt lange Listen', () => {
		expect(berichtLuecken([])).toEqual([]);
		const l = { strasse: 'Siemensstraße', gebaeude: 4, hausnummern: ['2', '6'], lat: 51, lon: 7 };
		expect(berichtLuecken([l]).at(-1)).toBe(
			'- [ ] Siemensstraße: 4 Gebäude, u. a. Nr. 2, 6 ([Karte](https://www.openstreetmap.org/#map=18/51.00000/7.00000))'
		);
		expect(berichtLuecken([l, l, l], 2).at(-1)).toBe('… und 1 weitere Straße.');
	});
});
