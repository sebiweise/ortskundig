import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pruefeConfig } from '../src/config.ts';

const gueltig = {
	stadt: 'Langenfeld (Rheinland)',
	stadtteile: [],
	_hinweis: 'Kommentar',
	amenity: ['cafe'],
	tourism: ['hotel'],
	ausschluss_namen: [],
	ausschluss_kategorien: ['office=government'],
	ort: 'Langenfeld',
	plz_standard: '40764'
};

describe('pruefeConfig', () => {
	it('akzeptiert eine gültige Config und setzt Standardwerte', () => {
		expect(pruefeConfig(gueltig)).toMatchObject({
			stadt: 'Langenfeld (Rheinland)',
			gebiet_datei: 'gebiet.geojson'
		});
	});

	it('meldet alle Fehler auf einmal, verständlich', () => {
		const fehler = () =>
			pruefeConfig({
				...gueltig,
				stadt: '',
				amenity: 'cafe',
				plz_standard: '4076',
				ausschluss_kategorien: ['government'],
				stadtteil: ['Richrath']
			});
		expect(fehler).toThrow(/„stadt“/);
		expect(fehler).toThrow(/„amenity“ muss eine Liste/);
		expect(fehler).toThrow(/plz_standard/);
		expect(fehler).toThrow(/schlüssel=wert/);
		expect(fehler).toThrow(/Tippfehler\?\): stadtteil/);
	});

	it('verbietet Anführungszeichen, die die Overpass-Abfrage brechen würden', () => {
		expect(() => pruefeConfig({ ...gueltig, stadt: 'Lan"genfeld' })).toThrow(/keine "/);
	});
});

describe('ortskundig.schema.json', () => {
	const schema = JSON.parse(
		readFileSync(new URL('../ortskundig.schema.json', import.meta.url), 'utf8')
	) as {
		properties: Record<string, unknown>;
	};

	it('kennt genau die Einträge, die pruefeConfig kennt', () => {
		const ausConfig = Object.keys(pruefeConfig({ stadt: 'X' }));
		const ausSchema = Object.keys(schema.properties).filter(
			(k) => !['$schema', '_hinweis'].includes(k)
		);
		expect(ausSchema.sort()).toEqual(ausConfig.sort());
	});

	it('die Beispiel-Config ist gültig', () => {
		const beispiel = JSON.parse(
			readFileSync(new URL('../beispiel/ortskundig.json', import.meta.url), 'utf8')
		);
		expect(() => pruefeConfig(beispiel)).not.toThrow();
	});
});

describe('overture', () => {
	it('ist aus und braucht geofabrik', () => {
		expect(pruefeConfig(gueltig).overture).toBe(false);
		expect(pruefeConfig({ ...gueltig, geofabrik: 'europe/x', overture: true }).overture).toBe(true);
		expect(() => pruefeConfig({ ...gueltig, overture: true })).toThrow(/braucht auch „geofabrik“/);
		expect(() => pruefeConfig({ ...gueltig, overture: 'ja' })).toThrow(/„overture“ muss true/);
	});
});

describe('firmen_nach_bezirk', () => {
	it('ist an und muss true oder false sein', () => {
		expect(pruefeConfig(gueltig).firmen_nach_bezirk).toBe(true);
		expect(pruefeConfig({ ...gueltig, firmen_nach_bezirk: false }).firmen_nach_bezirk).toBe(false);
		expect(() => pruefeConfig({ ...gueltig, firmen_nach_bezirk: 'nein' })).toThrow(
			/„firmen_nach_bezirk“ muss true/
		);
	});
});
