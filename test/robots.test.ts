import { describe, expect, it } from 'vitest';
import { istErlaubt, parseRobots } from '../src/robots.ts';

const AGENT = 'Mozilla/5.0 (compatible; ortskundig/2.0)';

describe('robots.txt', () => {
	const robots = `
# Kommentar
User-agent: *
Disallow: /intern/
Disallow: /*.pdf$
Allow: /intern/impressum

User-agent: BadBot
Disallow: /
`;
	const regeln = parseRobots(robots, AGENT);
	const erlaubt = (pfad: string) => istErlaubt(regeln, `https://x.de${pfad}`);

	it('wendet die Regeln für * an, nicht die anderer Bots', () => {
		expect(erlaubt('/')).toBe(true);
		expect(erlaubt('/impressum')).toBe(true);
		expect(erlaubt('/intern/geheim')).toBe(false);
	});

	it('längster Treffer gewinnt (Allow schlägt kürzeres Disallow)', () => {
		expect(erlaubt('/intern/impressum')).toBe(true);
	});

	it('versteht * und $', () => {
		expect(erlaubt('/datei.pdf')).toBe(false);
		expect(erlaubt('/datei.pdf?x=1')).toBe(true);
	});

	it('nutzt eine eigene Gruppe für unseren Bot statt *', () => {
		const eigene = parseRobots(
			'User-agent: *\nDisallow: /\n\nUser-agent: ortskundig\nDisallow:\n',
			AGENT
		);
		expect(istErlaubt(eigene, 'https://x.de/impressum')).toBe(true);
	});

	it('Disallow: / sperrt alles, leere Datei erlaubt alles', () => {
		expect(istErlaubt(parseRobots('User-agent: *\nDisallow: /', AGENT), 'https://x.de/a')).toBe(
			false
		);
		expect(istErlaubt(parseRobots('', AGENT), 'https://x.de/a')).toBe(true);
	});
});
