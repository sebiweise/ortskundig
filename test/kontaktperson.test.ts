import { describe, expect, it } from 'vitest';
import { bereinigePerson, werteAus } from '../src/impressum.ts';

describe('Kontaktperson für die Anrede', () => {
	it.each([
		['Häufige Fragen', ''],
		['Eine Weitergabe', ''],
		['Dieter Muster', 'Dieter Muster'],
		['Verarbeitung Verantwortlicher', ''],
		['Geschäftsführer Erika Muster', 'Erika Muster'],
		['Nachfolger Max Muster', 'Max Muster'],
		['Erika Muster, Lange Str', 'Erika Muster'],
		['Max Muster, Krummer Weg', 'Max Muster'],
		['Max Muster, Erika Muster-Platz', 'Max Muster, Erika Muster-Platz'],
		['Dr. Max Muster und Erika Muster', 'Dr. Max Muster und Erika Muster']
	])('%s → %s', (roh, erwartet) => {
		expect(bereinigePerson(roh)).toBe(erwartet);
	});

	it('nimmt den CEO, nicht Datenschutztext oder Webhoster', () => {
		const text =
			'Muster GmbH\nCEO: Max Muster\nVerantwortlicher\nEine Weitergabe an Dritte\nInhaber: Erika Hoster';
		expect(werteAus(text, 'https://muster.de').kontaktperson).toBe('Max Muster');
	});
});
