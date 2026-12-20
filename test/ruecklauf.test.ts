import { describe, expect, it } from 'vitest';
import { mischeErgaenzungen } from '../src/firmen.ts';
import { betrag, istSpende, rueckblick, spendenjahre } from '../src/ruecklauf.ts';
import { leereFirma } from '../src/typen.ts';

describe('Rücklauf', () => {
	it('liest Spenden und Beträge', () => {
		expect(['ja', 'x', '50', '20,00 €'].every(istSpende)).toBe(true);
		expect(['', 'nein', '0', '-', ' '].some(istSpende)).toBe(false);
		expect(betrag('50')).toBe(50);
		expect(betrag('1.250,50 €')).toBe(1250.5);
		expect(betrag('ja')).toBeUndefined();
	});

	it('findet Spendenjahre einer Zeile', () => {
		expect(
			spendenjahre({ gespendet_2024: 'ja', gespendet_2025: '', gespendet_2023: '20', name: 'x' })
		).toEqual([2024, 2023]);
	});

	it('fasst Jahre zusammen', () => {
		expect(
			rueckblick([
				{ gespendet_2025: '50', gespendet_2024: 'ja' },
				{ gespendet_2025: 'ja' },
				{ gespendet_2025: 'nein', gespendet_2024: '10,50' }
			])
		).toEqual([
			{ jahr: 2025, spender: 2, summe: 50, mitBetrag: 1 },
			{ jahr: 2024, spender: 2, summe: 10.5, mitBetrag: 1 }
		]);
	});

	it('gibt treuen Spendern Priorität A, wenn der Verein nichts gesetzt hat', () => {
		const f = (id: string) => ({ ...leereFirma(), osm_id: id, name: id });
		const { firmen } = mischeErgaenzungen(
			[f('node/1'), f('node/2'), f('node/3'), f('node/4')],
			[
				{ osm_id: 'node/1', gespendet_2025: 'ja' },
				{ osm_id: 'node/2', gespendet_2023: 'ja' },
				{ osm_id: 'node/3', gespendet_2025: '20', prioritaet: 'C' },
				{ osm_id: 'node/4', gespendet_2026: 'ja' }
			],
			'',
			2026
		);
		expect(firmen.map((x) => [x.prioritaet, x.gespendet_zuletzt])).toEqual([
			['A', '2025'],
			['', '2023'],
			['C', '2025'],
			['', '']
		]);
	});
});
