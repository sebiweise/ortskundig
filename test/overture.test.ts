import { describe, expect, it, vi } from 'vitest';
import { ergaenzePositionen } from '../src/firmen.ts';
import { enthaeltAnschrift } from '../src/impressum.ts';
import {
	abfrage,
	berichtVorschlaege,
	findeVorschlaege,
	neuesteAusgabe,
	type OvertureOrt,
	positionenAusOverture,
	pruefeVorschlaege,
	sortiereVorschlaege,
	VORSCHLAG_FELDER,
	zerlegeAnschrift
} from '../src/overture.ts';
import { leereFirma, type OsmElement } from '../src/typen.ts';

const ort = (name: string, anschrift: string, mehr: Partial<OvertureOrt> = {}): OvertureOrt => ({
	name,
	anschrift,
	plz: '40764',
	ort: 'Langenfeld (Rheinland)',
	website: null,
	kategorie: 'manufacturer',
	bereiche: ['services_and_business', 'manufacturer'],
	status: 'open',
	bewertung: 0.9,
	datensatz: 'meta',
	lon: 6.96,
	lat: 51.13,
	...mehr
});
const cfg = { ort: 'Langenfeld', ausschluss_namen: ['Geldautomat'] };
const namen = (orte: OvertureOrt[], ...rest: Partial<Parameters<typeof findeVorschlaege>>[]) =>
	findeVorschlaege(orte, [], [], (rest[0] as never) ?? [], cfg).map((v) => v.name);

describe('Overture-Abfrage', () => {
	it('nimmt die neueste Ausgabe', () => {
		const xml =
			'<Prefix>release/2026-11-18.0/</Prefix><Prefix>release/2026-12-16.0/</Prefix><Prefix>release/2026-12-16.1/</Prefix>';
		expect(neuesteAusgabe(xml)).toBe('2026-12-16.1');
		expect(() => neuesteAusgabe('<x/>')).toThrow(/keine Ausgabe/);
	});

	it('begrenzt auf das Gebiet und maskiert den Dateinamen', () => {
		const gebiet = {
			type: 'MultiPolygon',
			coordinates: [
				[
					[
						[6.9, 51.1],
						[7, 51.1],
						[7, 51.2],
						[6.9, 51.1]
					]
				]
			]
		};
		const sql = abfrage(gebiet, '2026-12-16.0', "/tmp/o'x.json");
		expect(sql).toContain('bbox.xmin BETWEEN 6.9 AND 7 AND bbox.ymin BETWEEN 51.1 AND 51.2');
		expect(sql).toContain("'/tmp/o''x.json'");
		expect(() => abfrage({ type: 'MultiPolygon', coordinates: [] }, 'x', 'y')).toThrow(
			/ohne Fläche/
		);
	});
});

describe('Anschriften', () => {
	it.each([
		['Hans-Böckler-Str. 62 A', 'Hans-Böckler-Str.', '62A'],
		['Raiffeisenstraße 9-10, Halle 3', 'Raiffeisenstraße', '9-10'],
		['Straße des 17. Juni 5', 'Straße des 17. Juni', '5'],
		['Winkelsweg', 'Winkelsweg', '']
	])('zerlegt %s', (anschrift, strasse, hausnummer) => {
		expect(zerlegeAnschrift(anschrift)).toEqual({ strasse, hausnummer });
	});

	it('findet die Anschrift im Impressum in anderer Schreibweise', () => {
		const text =
			'Muster GmbH\nHans-Böckler-Straße 62 a\n40764 Langenfeld\nMax-Planck-Ring 10 40764';
		expect(enthaeltAnschrift(text, 'Hans-Böckler-Str.', '62A')).toBe(true);
		expect(enthaeltAnschrift(text, 'Max-Planck-Ring', '10')).toBe(true);
		expect(enthaeltAnschrift(text, 'Max-Planck-Ring', '1')).toBe(false);
		expect(enthaeltAnschrift(text, 'Böckler-Straße', '')).toBe(false);
		expect(enthaeltAnschrift('Neue Hauptstr. 5', 'Hauptstraße', '6')).toBe(false);
		expect(enthaeltAnschrift('(Hauptstr.5)', 'Hauptstraße', '5')).toBe(true);
	});
});

describe('findeVorschlaege', () => {
	it('liefert Zeilen wie in ergaenzungen.csv, ohne Kontaktdaten', () => {
		const [v] = findeVorschlaege(
			[ort('Koll Steine', 'Carl-Leverkus-Str. 1', { website: 'https://koll-steine.de' })],
			[],
			[],
			[],
			cfg
		);
		expect(Object.keys(v)).toEqual([...VORSCHLAG_FELDER]);
		expect(v).toMatchObject({
			name: 'Koll Steine',
			strasse: 'Carl-Leverkus-Str.',
			hausnummer: '1',
			ort: 'Langenfeld',
			telefon: '',
			email: '',
			pruefung: 'nicht geprüft',
			bewertung: '0,90',
			quelle: 'Overture Maps (meta)'
		});
	});

	it('lässt Geschlossenes, Nicht-Betriebe und Unvollständiges weg', () => {
		expect(
			namen([
				ort('Zu', 'Ring 1', { status: 'permanently_closed' }),
				ort('Rathaus', 'Ring 2', { bereiche: ['community_and_government'] }),
				ort('Bürgerverein e. V.', 'Ring 3'),
				ort('Inhaber: Max Muster', 'Ring 4'),
				ort('Geldautomat', 'Ring 5'),
				ort('Ohne Nummer', 'Ring'),
				ort('Gut', 'Ring 6', { bereiche: null })
			])
		).toEqual(['Gut']);
	});

	it('erkennt Dubletten und behält die bessere Bewertung', () => {
		const vorschlaege = findeVorschlaege(
			[
				ort('Keysers Und Lehr', 'Ring 10', { website: 'http://www.kl.de', bewertung: 0.5 }),
				ort('KL-Entsorgung GmbH', 'Ring 10', { website: 'https://kl.de/', bewertung: 0.8 }),
				ort('KL Entsorgung', 'Ring 10', { bewertung: 0.95 }),
				ort('Schmidt GmbH', 'Ring 10')
			],
			[],
			[],
			[],
			cfg
		);
		expect(vorschlaege.map((v) => [v.name, v.website])).toEqual([
			['KL Entsorgung', 'https://kl.de/'],
			['Schmidt GmbH', '']
		]);
	});

	it('überspringt Firmen aus Liste und OSM und abgelehnte Vorschläge', () => {
		const firma = { ...leereFirma(), name: 'Autotechnik Hänke', strasse: 'Ring', hausnummer: '1' };
		const schule: OsmElement = {
			type: 'node',
			id: 1,
			lat: 51.13,
			lon: 6.96,
			tags: { name: 'Musterwerkstatt', amenity: 'school' }
		};
		const haltestelle: OsmElement = {
			...schule,
			tags: { name: 'Lager Nord', public_transport: 'platform' }
		};
		const gefunden = findeVorschlaege(
			[
				ort('Autotechnik Haenke / Hänke', 'Ring 1'),
				ort('Musterwerkstatt Langenfeld', 'Ring 7'),
				ort('Abgelehnt GmbH', 'Ringstr. 3'),
				ort('Lager Nord', 'Ring 9')
			],
			[firma],
			[schule, haltestelle],
			[{ name: 'Abgelehnt GmbH', strasse: 'Ringstraße', hausnummer: '3', ausschliessen: 'ja' }],
			cfg
		);
		expect(gefunden.map((v) => v.name)).toEqual(['Lager Nord']);
	});

	it('hält den Ortsnamen nicht für eine Gemeinsamkeit', () => {
		expect(namen([ort('Yoga Langenfeld', 'Ring 1'), ort('Piano Langenfeld', 'Ring 1')])).toEqual([
			'Yoga Langenfeld',
			'Piano Langenfeld'
		]);
	});
});

describe('Positionen für ergaenzungen.csv', () => {
	it('nimmt die Hausadresse aus OSM, sonst Overture', () => {
		const a = { ...leereFirma(), name: 'A', strasse: 'Ringstr.', hausnummer: '3' };
		const b = { ...leereFirma(), name: 'Koll Steine', strasse: 'Weg', hausnummer: '1' };
		const c = { ...leereFirma(), name: 'C', strasse: 'Weg', hausnummer: '99' };
		ergaenzePositionen(
			[a, b, c],
			[
				{
					type: 'way',
					id: 1,
					center: { lat: 51, lon: 7 },
					tags: { 'addr:street': 'Ringstraße', 'addr:housenumber': '3' }
				}
			]
		);
		positionenAusOverture([a, b, c], [ort('Koll Steine GmbH', 'Weg 1')]);
		expect([a.lat, b.lat, c.lat]).toEqual(['51.000000', '51.130000', '']);
	});
});

describe('pruefeVorschlaege', () => {
	const drei = () =>
		findeVorschlaege(
			[
				ort('Alpha', 'Allee 1', { website: 'alpha.de' }),
				ort('Beta', 'Lückenstr. 2', { website: 'beta.de' }),
				ort('Gamma', 'Allee 3')
			],
			[],
			[],
			[],
			cfg
		);

	it('prüft Straßen mit Lücken zuerst; Bestätigte stehen oben', async () => {
		const pruefe = vi.fn((w: string) =>
			Promise.resolve(
				w === 'beta.de' ? ('Adresse bestätigt' as const) : ('Website nicht erreichbar' as const)
			)
		);
		const v = drei();
		await pruefeVorschlaege(v, ['Lückenstraße'], Date.now() + 10_000, pruefe);
		expect(pruefe.mock.calls.map((c) => c[0])).toEqual(['beta.de', 'alpha.de']);
		expect(sortiereVorschlaege(v).map((x) => [x.name, x.pruefung])).toEqual([
			['Beta', 'Adresse bestätigt'],
			['Alpha', 'Website nicht erreichbar'],
			['Gamma', 'keine Website']
		]);
		expect(berichtVorschlaege(v, 1).slice(-3)).toEqual([
			'- Allee: 2, davon 0 bestätigt',
			'',
			'… und 1 weitere Straße.'
		]);
	});

	it('hört auf, wenn das Zeitbudget verbraucht ist', async () => {
		const pruefe = vi.fn();
		const v = drei();
		await pruefeVorschlaege(v, [], Date.now() - 1, pruefe);
		expect(pruefe).not.toHaveBeenCalled();
		expect(v[0].pruefung).toBe('nicht geprüft');
		const bericht = berichtVorschlaege(v).join('\n');
		expect(bericht).toContain('nicht geprüft');
		expect(bericht).not.toContain('bestätigt');
	});
});
