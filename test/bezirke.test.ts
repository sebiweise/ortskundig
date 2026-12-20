import { describe, expect, it } from 'vitest';
import {
	bezirkeDerKarte,
	blattName,
	leseBezirksKarte,
	linienLage,
	nachLaufweg,
	normalisiereStrasse,
	ordneBezirke,
	pruefeBezirke,
	type Punkt,
	unbekannteStrassen
} from '../src/bezirke.ts';
import { pruefeConfig } from '../src/config.ts';
import { type Firma, leereFirma } from '../src/typen.ts';

const firma = (name: string, strasse: string, hausnummer = '', bezirk = ''): Firma => ({
	...leereFirma(),
	name,
	strasse,
	hausnummer,
	bezirk
});

describe('Sammelbezirke', () => {
	it('erkennt Schreibweisen derselben Straße', () => {
		expect(normalisiereStrasse('Hauptstr.')).toBe(normalisiereStrasse('Hauptstraße'));
		expect(normalisiereStrasse('Haupt-Strasse')).toBe(normalisiereStrasse('hauptstraße'));
		expect(normalisiereStrasse('Strückerweg')).not.toBe(normalisiereStrasse('Hauptstraße'));
	});

	it('ordnet nach Straße und Hausnummernbereich zu, Ergänzungen gehen vor', () => {
		const firmen = [
			firma('A', 'Hauptstr.', '12'),
			firma('B', 'Hauptstraße', '150a'),
			firma('C', 'Kaiserstraße', '3'),
			firma('D', 'Hauptstraße', '12', 'Sonderbezirk'),
			firma('E', 'Feldweg', '1'),
			firma('F', '', '')
		];
		const offen = ordneBezirke(firmen, {
			Richrath: ['Kaiserstraße', 'Hauptstraße 1-99'],
			Wiescheid: ['Hauptstraße 100-400']
		});
		expect(firmen.map((f) => f.bezirk)).toEqual([
			'Richrath',
			'Wiescheid',
			'Richrath',
			'Sonderbezirk',
			'',
			''
		]);
		expect(offen).toEqual(['Feldweg']);
	});

	it('findet doppelte und verdrehte Einträge', () => {
		expect(pruefeBezirke({ A: ['Hauptstraße'], B: ['Hauptstr.'] })[0]).toMatch(
			/Hausnummern angeben/
		);
		expect(pruefeBezirke({ A: ['Hauptstraße 50-10'] })[0]).toMatch(/verdreht/);
		expect(pruefeBezirke({ A: ['Hauptstraße 1-49'], B: ['Hauptstraße 50-99'] })).toEqual([]);
	});

	it('prüft die Form in der Config', () => {
		expect(() => pruefeConfig({ stadt: 'X', bezirke: ['a'] })).toThrow(/bezirke/);
		expect(() => pruefeConfig({ stadt: 'X', bezirke: { A: [] } })).toThrow(/bezirke/);
		expect(pruefeConfig({ stadt: 'X', bezirke: { ' A ': [' Weg '] } }).bezirke).toEqual({
			A: ['Weg']
		});
	});

	it('baut gültige, eindeutige Blattnamen', () => {
		const vergeben = new Set(['alle']);
		expect(blattName('Alle', vergeben)).toBe('Alle (2)');
		expect(blattName('Nord/Süd: [1]', vergeben)).toBe('Nord-Süd- -1-');
		expect(blattName('x'.repeat(40), vergeben)).toHaveLength(31);
	});

	it('sortiert nach Laufweg', () => {
		const sortiert = nachLaufweg([
			firma('c', 'Bachstraße', '10'),
			firma('a', '', ''),
			firma('b', 'Bachstraße', '2'),
			firma('d', 'Am Markt', '1')
		]);
		expect(sortiert.map((f) => f.name)).toEqual(['d', 'b', 'c', 'a']);
	});
});

describe('Bezirkskarte', () => {
	// Zwei parallele Straßenzüge in Ost-West-Richtung, ca. 1,1 km auseinander (0,01° Breite).
	const karte = leseBezirksKarte({
		type: 'FeatureCollection',
		features: [
			{
				type: 'Feature',
				properties: { bezirk: 'Nord' },
				geometry: {
					type: 'LineString',
					coordinates: [
						[7.0, 51.11],
						[7.01, 51.11]
					]
				}
			},
			{
				type: 'Feature',
				properties: { bezirk: 'Süd' },
				geometry: {
					type: 'LineString',
					coordinates: [
						[7.0, 51.1],
						[7.01, 51.1]
					]
				}
			},
			{
				type: 'Feature',
				properties: { bezirk: 'Feld' },
				geometry: {
					type: 'Polygon',
					coordinates: [
						[
							[7.02, 51.1],
							[7.03, 51.1],
							[7.03, 51.11],
							[7.02, 51.11],
							[7.02, 51.1]
						]
					]
				}
			}
		]
	});
	const at = (name: string, strasse: string, lon: number, lat: number, bezirk = ''): Firma => ({
		...firma(name, strasse, '1', bezirk),
		lon: String(lon),
		lat: String(lat)
	});

	it('teilt geteilte Straßen nach Lage und lässt ferne Abschnitte ohne Bezirk', () => {
		const firmen = [
			at('a', 'Hauptstraße', 7.005, 51.1102), // 22 m nördlich der Linie Nord
			at('b', 'Hauptstraße', 7.005, 51.1003), // 33 m an Süd
			at('c', 'Hauptstraße', 7.005, 51.105), // dazwischen, > 500 m weg
			at('d', 'Nebenweg', 7.005, 51.1101), // nahe Nord, aber nicht gelistet
			at('e', 'Feldweg', 7.025, 51.105) // in der Fläche Feld
		];
		const offen = ordneBezirke(
			firmen,
			{ Nord: ['Hauptstraße'], Süd: ['Hauptstraße'], Feld: ['Feldweg'] },
			karte,
			60
		);
		expect(firmen.map((f) => f.bezirk)).toEqual(['Nord', 'Süd', '', '', 'Feld']);
		// Die Karte hat Flächen: Nebenweg liegt außerhalb und gilt nicht als offen.
		expect(offen).toEqual([]);
	});

	it('nutzt ohne Straßenliste alle Bezirke der Karte, ohne Koordinaten die Liste', () => {
		const ohneListe = [at('a', 'Irgendwo', 7.005, 51.1101)];
		ordneBezirke(ohneListe, {}, karte);
		expect(ohneListe[0].bezirk).toBe('Nord');
		const ohneLage = [firma('x', 'Eindeutig', '3'), firma('y', 'Hauptstraße', '3')];
		ordneBezirke(ohneLage, { Nord: ['Eindeutig', 'Hauptstraße'], Süd: ['Hauptstraße'] }, karte);
		expect(ohneLage.map((f) => f.bezirk)).toEqual(['Nord', '']);
	});

	it('ordnet Firmen in Flächen auch ohne gelistete Straße zu, Linien gehen vor', () => {
		const firmen = [
			at('g', 'Industriestraße', 7.025, 51.105), // in Fläche Feld, Straße nirgends gelistet
			at('h', 'Hauptstraße', 7.005, 51.1102) // an Linie Nord
		];
		const offen = ordneBezirke(firmen, { Nord: ['Hauptstraße'], Süd: ['Hauptstraße'] }, karte, 60);
		expect(firmen.map((f) => f.bezirk)).toEqual(['Feld', 'Nord']);
		expect(offen).toEqual([]);
	});

	it('meldet mit Flächen keine offenen Straßen außerhalb', () => {
		const firmen = [at('d', 'Nebenweg', 7.005, 51.1101)];
		expect(ordneBezirke(firmen, { Nord: ['Hauptstraße'] }, karte, 60)).toEqual([]);
	});

	it('erlaubt doppelte Straßen nur mit Karte und meldet kaputte Dateien', () => {
		expect(pruefeBezirke({ A: ['Hauptstraße'], B: ['Hauptstraße'] }, true)).toEqual([]);
		expect(() =>
			leseBezirksKarte({
				type: 'FeatureCollection',
				features: [{ properties: {}, geometry: { type: 'Point', coordinates: [0, 0] } }]
			})
		).toThrow(/bezirk/);
		expect(bezirkeDerKarte(karte)).toEqual(['Feld', 'Nord', 'Süd']);
		expect(() => pruefeConfig({ stadt: 'X', bezirke_abstand: 1000 })).toThrow(/bezirke_abstand/);
	});
});

describe('Prüfung der Bezirkskarte gegen OSM', () => {
	// Hauptstraße läuft west-östlich, Bahnhofstraße nord-südlich (je etwa 700 m).
	const haupt: Punkt[] = [
		[6.95, 51.13],
		[6.96, 51.13]
	];
	const bahnhof: Punkt[] = [
		[6.97, 51.12],
		[6.97, 51.13]
	];
	const strassen = new Map([
		[normalisiereStrasse('Hauptstraße'), [haupt]],
		[normalisiereStrasse('Bahnhofstraße'), [bahnhof]]
	]);
	const bezirke = { Nord: ['Hauptstraße'], Ost: ['Bahnhofstraße 1-99'] };
	const karteMit = (versatz: number) =>
		leseBezirksKarte({
			type: 'FeatureCollection',
			features: [
				{
					type: 'Feature',
					properties: { bezirk: 'Nord' },
					geometry: { type: 'LineString', coordinates: haupt.map(([x, y]) => [x, y + versatz]) }
				},
				{
					type: 'Feature',
					properties: { bezirk: 'Ost' },
					geometry: { type: 'LineString', coordinates: bahnhof.map(([x, y]) => [x + versatz, y]) }
				}
			]
		});

	it('misst, wie weit die Linien neben den Straßen ihrer Liste liegen', () => {
		expect(linienLage(karteMit(0), bezirke, strassen)?.median).toBeLessThan(1);
		// 0,0004° ≈ 44 m nach Norden bzw. 28 m nach Osten
		const lage = linienLage(karteMit(0.0004), bezirke, strassen);
		expect(lage?.median).toBeGreaterThan(25);
		expect(lage?.bezirke.map((b) => b.bezirk)).toEqual(['Nord', 'Ost']);
		expect(lage?.bezirke[0].median).toBeCloseTo(44, 0);
	});

	it('vergleicht nur mit Straßen, die es gibt', () => {
		expect(linienLage(karteMit(0), { Nord: ['Gibtsnicht'] }, strassen)).toBeUndefined();
	});

	it('findet unbekannte Straßennamen und schlägt die gemeinte Schreibweise vor', () => {
		const namen = ['August-Stader-Straße', 'Margarethenstraße', 'Bonner Straße', 'Hardt'];
		expect(
			unbekannteStrassen(
				{
					A: ['A.-Stader-Straße', 'Bonner Str. 1-20', 'Hardt'],
					B: ['Margaretenstraße', 'Margaretenstraße 3-9', 'Ganz Woanders'],
					C: ['Hardtstraße']
				},
				namen
			)
		).toEqual([
			{ strasse: 'A.-Stader-Straße', vorschlag: 'August-Stader-Straße' },
			{ strasse: 'Margaretenstraße', vorschlag: 'Margarethenstraße' },
			{ strasse: 'Ganz Woanders', vorschlag: undefined },
			// zu kurz für einen Teiltreffer: kein Vorschlag „Hardt“
			{ strasse: 'Hardtstraße', vorschlag: undefined }
		]);
	});
});
