import { describe, expect, it } from 'vitest';
import { karte } from '../src/ausgabe.ts';
import { serienbrief } from '../src/serienbrief.ts';
import { type Firma, leereFirma } from '../src/typen.ts';

const firma = (felder: Partial<Firma>): Firma => ({ ...leereFirma(), ...felder });

describe('Serienbrief', () => {
	it('baut neutrale Anreden, Dank und Adressen; ohne Adresse kein Brief', () => {
		const zeilen = serienbrief(
			[
				firma({
					name: 'Bäcker',
					strasse: 'Hauptstraße',
					hausnummer: '3',
					plz: '40764',
					ort: 'Langenfeld',
					anrede_name: 'Anna Muster',
					gespendet_zuletzt: '2025'
				}),
				firma({
					name: 'Metzger',
					strasse: 'Bachweg',
					plz: '40764',
					briefanrede: 'Lieber Herr Fleisch,',
					gespendet_zuletzt: '2020'
				}),
				firma({ name: 'Ohne Adresse', email: 'a@b.de' })
			],
			2026
		);
		expect(zeilen).toHaveLength(2);
		expect(zeilen[0]).toMatchObject({
			firma: 'Bäcker',
			zu_haenden: 'z. Hd. Anna Muster',
			strasse: 'Hauptstraße 3',
			plz_ort: '40764 Langenfeld',
			anrede: 'Guten Tag Anna Muster,',
			dank: 'vielen Dank für Ihre Unterstützung im Jahr 2025!'
		});
		expect(zeilen[1]).toMatchObject({ anrede: 'Lieber Herr Fleisch,', dank: '', plz_ort: '40764' });
	});

	it('Karte enthält keine Kontaktdaten', () => {
		const geo = karte([
			firma({
				name: 'A',
				lat: '51.1',
				lon: '6.9',
				kontaktperson: 'Anna',
				email: 'a@b.de',
				telefon: '1'
			}),
			firma({ name: 'Ohne Koordinaten' })
		]) as {
			features: { properties: Record<string, string>; geometry: { coordinates: number[] } }[];
		};
		expect(geo.features).toHaveLength(1);
		expect(geo.features[0].geometry.coordinates).toEqual([6.9, 51.1]);
		expect(JSON.stringify(geo)).not.toMatch(/Anna|a@b\.de/);
	});
});
