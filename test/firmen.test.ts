import { describe, expect, it } from 'vitest';
import {
	elementeZuFirmen,
	kategorie,
	mischeErgaenzungen,
	normalisiereEmail,
	normalisiereOrt,
	sortiere,
	vergleichsSchluessel
} from '../src/firmen.ts';
import { baueQuery, polysAusGeojson } from '../src/overpass.ts';
import { vergleiche } from '../src/ausgabe.ts';
import { type Config, type OsmElement, leereFirma } from '../src/typen.ts';

const cfg: Config = {
	stadt: 'Langenfeld (Rheinland)',
	stadtteile: [],
	gebiet_datei: 'gebiet.geojson',
	amenity: ['cafe', 'pub', 'fuel'],
	tourism: ['hotel'],
	ausschluss_namen: ['Geldautomat'],
	ausschluss_kategorien: ['office=government', 'healthcare=hospital'],
	ort: 'Langenfeld',
	plz_standard: '40764',
	impressum: true,
	overture: false,
	titel: 'Firmenliste',
	bezirke: {},
	firmen_nach_bezirk: true,
	bezirke_abstand: 60
};

const elemente: OsmElement[] = [
	{
		type: 'node',
		id: 1,
		lat: 51.13,
		lon: 6.94,
		tags: {
			name: 'REWE',
			shop: 'supermarket',
			brand: 'REWE',
			'addr:street': 'A-Str',
			'addr:housenumber': '1',
			'addr:city': 'Langenfeld (Rheinland)'
		}
	},
	{
		type: 'node',
		id: 2,
		lat: 51.13,
		lon: 6.94,
		tags: {
			name: 'Elektro Schmitz',
			craft: 'electrician',
			'addr:street': 'Z-Str',
			'addr:housenumber': '2'
		}
	},
	{
		type: 'way',
		id: 22,
		center: { lat: 51.13, lon: 6.94 },
		tags: {
			name: 'Elektro Schmitz',
			building: 'commercial',
			'addr:street': 'Z-Str',
			'addr:housenumber': '2',
			website: 'https://schmitz.de'
		}
	},
	// Tankstelle: Gebäude und Punkt mit verschiedenen Hausnummern, 18 m auseinander.
	{
		type: 'way',
		id: 30,
		center: { lat: 51.1, lon: 6.95 },
		tags: { name: 'Aral', amenity: 'fuel', 'addr:street': 'Hardt', 'addr:housenumber': '74' }
	},
	{
		type: 'node',
		id: 31,
		lat: 51.10016,
		lon: 6.95,
		tags: {
			name: 'Aral',
			amenity: 'fuel',
			'addr:street': 'Hardt',
			'addr:housenumber': '76',
			phone: '+49 2173 1'
		}
	},
	// Zweite Aral-Filiale, weit weg: bleibt eigener Eintrag.
	{
		type: 'node',
		id: 32,
		lat: 51.12,
		lon: 6.97,
		tags: { name: 'Aral', amenity: 'fuel', 'addr:street': 'Opladener Str', 'addr:housenumber': '5' }
	},
	{ type: 'node', id: 3, lat: 51.15, lon: 6.95, tags: { name: 'Kiosk', shop: 'kiosk' } },
	{
		type: 'node',
		id: 4,
		lat: 51.1502,
		lon: 6.9501,
		tags: { 'addr:street': 'Kaiserstraße', 'addr:housenumber': '7', 'addr:postcode': '40764' }
	},
	// Firma mit Straße, aber ohne PLZ; Nachbaradresse in derselben Straße hat eine.
	{
		type: 'node',
		id: 8,
		lat: 51.16,
		lon: 6.96,
		tags: {
			name: 'Friseur',
			shop: 'hairdresser',
			'addr:street': 'Rosenweg',
			'addr:housenumber': '3'
		}
	},
	{
		type: 'node',
		id: 9,
		lat: 51.161,
		lon: 6.96,
		tags: { 'addr:street': 'Rosenweg', 'addr:housenumber': '9', 'addr:postcode': '40765' }
	},
	{ type: 'node', id: 5, lat: 51.2, lon: 7.0, tags: { name: 'Weit weg', shop: 'bakery' } },
	{
		type: 'node',
		id: 6,
		lat: 51.13,
		lon: 6.94,
		tags: { name: 'Bushaltestelle', highway: 'bus_stop' }
	},
	{ type: 'node', id: 7, lat: 51.13, lon: 6.94, tags: { name: 'Geldautomat', office: 'x' } },
	{ type: 'node', id: 10, lat: 51.13, lon: 6.94, tags: { name: 'Rathaus', office: 'government' } },
	{
		type: 'way',
		id: 11,
		center: { lat: 51.13, lon: 6.94 },
		tags: { name: 'Klinik', healthcare: 'hospital' }
	}
];

describe('elementeZuFirmen', () => {
	const { firmen, statistik } = elementeZuFirmen(elemente, cfg);
	const nach = (name: string) => firmen.filter((f) => f.name === name);

	it('übernimmt nur Betriebe, ohne Ausschlüsse (Name, Kategorie) und ohne reine Adressen', () => {
		expect([...new Set(firmen.map((f) => f.name))].sort()).toEqual([
			'Aral',
			'Elektro Schmitz',
			'Friseur',
			'Kiosk',
			'REWE',
			'Weit weg'
		]);
	});

	it('führt Dubletten über gleiche Adresse und über Abstand zusammen', () => {
		expect(nach('Elektro Schmitz')).toHaveLength(1);
		expect(nach('Elektro Schmitz')[0].website).toBe('https://schmitz.de');
		const aral = nach('Aral');
		expect(aral).toHaveLength(2);
		// Felder des zusammengeführten Eintrags werden ergänzt (Telefon vom Punkt).
		expect(aral.find((f) => f.strasse === 'Hardt')?.telefon).toBe('+49 2173 1');
		expect(statistik.dublettenZusammengefuehrt).toBe(2);
	});

	it('markiert Ketten und vereinheitlicht den Ort', () => {
		expect(nach('REWE')[0]).toMatchObject({ kette: 'REWE', ort: 'Langenfeld' });
		expect(nach('Kiosk')[0].ort).toBe('Langenfeld');
	});

	it('ergänzt die nächste Hausadresse im Umkreis von 40 m', () => {
		expect(nach('Kiosk')[0]).toMatchObject({
			strasse: 'Kaiserstraße',
			hausnummer: '7',
			plz: '40764'
		});
		expect(nach('Kiosk')[0].quelle).toMatch(/Adresse ermittelt \(~\d+ m\)/);
		expect(nach('Weit weg')[0].strasse).toBe('');
	});

	it('ergänzt die PLZ aus derselben Straße, sonst den Standard', () => {
		expect(nach('Friseur')[0].plz).toBe('40765');
		expect(nach('REWE')[0].plz).toBe('40764');
		expect(nach('Weit weg')[0].plz).toBe('');
	});
});

describe('normalisiereOrt und vergleichsSchluessel', () => {
	it('entfernt Klammerzusätze', () => {
		expect(normalisiereOrt('Langenfeld (Rheinland)')).toBe('Langenfeld');
	});

	it('vereinheitlicht Straße, ß und Satzzeichen', () => {
		expect(vergleichsSchluessel('Bäckerei Müller', 'Hauptstr.', '5a')).toBe(
			vergleichsSchluessel('BÄCKEREI MÜLLER', 'Hauptstraße', '5 a')
		);
	});
});

describe('mischeErgaenzungen und sortiere', () => {
	const { firmen } = elementeZuFirmen(elemente, cfg);
	const { firmen: gemischt, verwaist } = mischeErgaenzungen(
		firmen,
		[
			{ osm_id: 'way/22', prioritaet: 'A', ansprechpartner: 'Herr Schmitz', notiz: 'spendet' },
			{ osm_id: 'node/3', ausschliessen: 'ja' },
			{ name: 'Schreinerei Weber', strasse: 'Wiescheider Weg', hausnummer: '12' },
			// osm_id hat sich geändert (Punkt → Gebäude), Name + Adresse passen noch.
			{
				osm_id: 'node/999',
				name: 'Friseur',
				strasse: 'Rosenweg',
				hausnummer: '3',
				prioritaet: 'B'
			},
			// Firma gibt es nicht mehr.
			{ osm_id: 'node/998', name: 'Alte Metzgerei', notiz: 'immer großzügig' }
		],
		cfg.ort
	);
	const nach = (name: string) => gemischt.find((f) => f.name === name);

	it('übernimmt Notizen, Ausschlüsse und manuelle Firmen', () => {
		expect(gemischt.find((f) => f.osm_id === 'node/3')).toBeUndefined();
		expect(nach('Schreinerei Weber')).toMatchObject({
			osm_id: 'manuell/schreinerei-weber',
			quelle: 'manuell',
			ort: 'Langenfeld',
			kontakt_quelle: 'Verein'
		});
	});

	it('findet Firmen mit geänderter osm_id über Name und Adresse', () => {
		expect(nach('Friseur')?.prioritaet).toBe('B');
	});

	it('meldet Ergänzungen ohne Treffer als verwaist', () => {
		expect(verwaist).toEqual([
			expect.objectContaining({ osm_id: 'node/998', name: 'Alte Metzgerei' })
		]);
	});

	it('sortiert Priorität zuerst, Ketten und Einträge ohne Straße ans Ende', () => {
		const namen = sortiere(gemischt).map((f) => f.name);
		expect(namen.slice(0, 2)).toEqual(['Elektro Schmitz', 'Friseur']);
		expect(namen.at(-1)).toBe('REWE');
		expect(namen.indexOf('Weit weg')).toBeGreaterThan(namen.indexOf('Schreinerei Weber'));
	});
});

describe('Gebiet und Abfrage', () => {
	it('wandelt GeoJSON (lon/lat) in Overpass-Polygone (lat/lon)', () => {
		const gj = {
			type: 'FeatureCollection',
			features: [
				{
					type: 'Feature',
					geometry: {
						type: 'Polygon',
						coordinates: [
							[
								[6.93, 51.12],
								[6.99, 51.12],
								[6.99, 51.15],
								[6.93, 51.12]
							]
						]
					}
				}
			]
		};
		expect(polysAusGeojson(gj)).toEqual([
			'51.120000 6.930000 51.120000 6.990000 51.150000 6.990000 51.120000 6.930000'
		]);
	});

	it('fragt Betriebe und Adressen im Gebiet ab', () => {
		const q = baueQuery(cfg, {
			vorspann: 'area["name"="X"]->.gebiet;\n',
			filter: ['(area.gebiet)'],
			beschreibung: ''
		});
		expect(q).toContain('nwr["name"]["amenity"~"^(cafe|pub|fuel)$"](area.gebiet);');
		expect(q).toContain(
			'nwr["name"][~"^(shop|craft|office|healthcare|industrial|company)$"~"."](area.gebiet);'
		);
		expect(q).toContain('nwr["addr:street"]["addr:housenumber"][!"name"](area.gebiet);');
		expect(q.match(/out center tags;/g)).toHaveLength(2);
	});
});

describe('vergleiche', () => {
	const { firmen } = elementeZuFirmen(elemente, cfg);

	it('findet neue und weggefallene Firmen', () => {
		const { neu, weg } = vergleiche(
			firmen,
			firmen
				.filter((f) => f.name !== 'Kiosk')
				.map((f) => ({ ...f }))
				.concat([{ ...firmen[0], osm_id: 'node/99', name: 'Alt', strasse: 'X' }]),
			true
		);
		expect(neu.map((f) => f.name)).toEqual(['Kiosk']);
		expect(weg.map((f) => f.osm_id)).toEqual(['node/99']);
	});

	it('erkennt dieselbe Firma trotz neuer osm_id', () => {
		const alt = firmen.map((f) => ({ ...f, osm_id: `${f.osm_id}-alt` }));
		expect(vergleiche(firmen, alt, true)).toEqual({ neu: [], weg: [] });
	});

	it('meldet beim ersten Lauf nichts als neu', () => {
		expect(vergleiche(firmen, [], false).neu).toEqual([]);
	});
});

describe('normalisiereEmail', () => {
	it.each([
		['info@paXos.GMBH', 'info@paxos.gmbh'],
		['mailto:Kontakt@Firma.de', 'Kontakt@firma.de'],
		['a@x.de; b@y.de', 'a@x.de'],
		['keine-mail', ''],
		['info@localhost', '']
	])('„%s“ → „%s“', (roh, erwartet) => {
		expect(normalisiereEmail(roh)).toBe(erwartet);
	});
});

describe('sortiere (deutsch)', () => {
	it('sortiert Umlaute bei ihrem Grundbuchstaben und Hausnummern numerisch', () => {
		const f = (strasse: string, hausnummer: string) => ({
			...leereFirma(),
			name: `${strasse} ${hausnummer}`,
			strasse,
			hausnummer
		});
		const sortiert = sortiere([
			f('Zeppelinstraße', '1'),
			f('Ährenweg', '2'),
			f('Hauptstraße', '10'),
			f('Hauptstraße', '9'),
			f('Bahnhofstraße', '1')
		]).map((x) => x.name);
		expect(sortiert).toEqual([
			'Ährenweg 2',
			'Bahnhofstraße 1',
			'Hauptstraße 9',
			'Hauptstraße 10',
			'Zeppelinstraße 1'
		]);
	});
});

describe('kategorie (gleicher Filter für Geofabrik und Overpass)', () => {
	it.each([
		[{ shop: 'bakery' }, 'shop=bakery'],
		[{ craft: 'electrician', building: 'yes' }, 'craft=electrician'],
		[{ amenity: 'cafe' }, 'amenity=cafe'],
		[{ amenity: 'shelter' }, ''],
		[{ amenity: 'school', building: 'school' }, ''],
		[{ amenity: 'parking', building: 'commercial' }, 'building=commercial'],
		[{ tourism: 'hotel' }, 'tourism=hotel'],
		[{ tourism: 'information' }, ''],
		[{ building: 'yes' }, ''],
		[{ highway: 'bus_stop' }, '']
	])('%o → „%s“', (tags, erwartet) => {
		expect(kategorie(tags as Record<string, string>, cfg)).toBe(erwartet);
	});
});
