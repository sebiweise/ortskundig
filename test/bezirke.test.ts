import { describe, expect, it } from 'vitest';
import {
	blattName,
	nachLaufweg,
	normalisiereStrasse,
	ordneBezirke,
	pruefeBezirke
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
