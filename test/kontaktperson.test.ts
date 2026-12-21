import { describe, expect, it } from 'vitest';
import { bereinigePerson } from '../src/impressum.ts';

describe('Kontaktperson für die Anrede', () => {
	it.each([
		['Häufige Fragen', ''],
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
});
