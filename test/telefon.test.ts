import { describe, expect, it } from 'vitest';
import { normalisiereTelefon } from '../src/telefon.ts';

describe('Telefon', () => {
	it.each([
		['02173 / 12 34-5', '+49 2173 12345'],
		['Tel.: (02173) 123456', '+49 2173 123456'],
		['+49 (0) 2173 123456', '+49 2173 123456'],
		['0049 2173 12 34 56', '+49 2173 123456'],
		['+492173123456', '+49 2173123456'],
		['0171-1234567', '+49 171 1234567'],
		['+31 20 123 4567', '+31 20 1234567'],
		['02173 1234; 02173 5678', '+49 2173 1234; +49 2173 5678'],
		['auf Anfrage', 'auf Anfrage'],
		['', '']
	])('%s → %s', (roh, erwartet) => {
		expect(normalisiereTelefon(roh)).toBe(erwartet);
	});
});
