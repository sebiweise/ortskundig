import { describe, expect, it } from 'vitest';
import {
	changelogFortschreiben,
	naechsteVersion,
	notizen,
	versionenInDoku
} from '../scripts/release.ts';

const changelog = `# Changelog

Intro.

## Unveröffentlicht

- Neu: A
- Fix: B

## v1.2.0 – 2026-12-20

- Worker
`;

describe('Release', () => {
	it.each([
		['1.2.0', 'patch', '1.2.1'],
		['1.2.3', 'minor', '1.3.0'],
		['1.2.3', 'major', '2.0.0']
	] as const)('%s + %s = %s', (v, art, neu) => {
		expect(naechsteVersion(v, art)).toBe(neu);
	});

	it('macht aus „Unveröffentlicht“ die neue Version und legt einen leeren Abschnitt an', () => {
		const neu = changelogFortschreiben(changelog, '1.2.1', '2026-12-21');
		expect(neu).toContain(
			'## Unveröffentlicht\n\n## v1.2.1 – 2026-12-21\n\n- Neu: A\n- Fix: B\n\n## v1.2.0'
		);
		expect(notizen(neu, '1.2.1')).toBe('- Neu: A\n- Fix: B');
		expect(notizen(neu, '1.2.0')).toBe('- Worker');
	});

	it('verweigert ein Release ohne Einträge', () => {
		const leer = changelogFortschreiben(changelog, '1.2.1', '2026-12-21');
		expect(() => changelogFortschreiben(leer, '1.2.2', '2026-12-21')).toThrow(/steht nichts/);
	});

	it('zieht alle drei Actions in der Doku nach', () => {
		const text =
			'uses: sebiweise/ortskundig@v1.2.0\nuses: sebiweise/ortskundig/hochladen@v1.1.0\nuses: sebiweise/ortskundig/worker@v1.2.0\nandere/action@v1.2.0';
		expect(versionenInDoku(text, '1.3.0')).toBe(
			'uses: sebiweise/ortskundig@v1.3.0\nuses: sebiweise/ortskundig/hochladen@v1.3.0\nuses: sebiweise/ortskundig/worker@v1.3.0\nandere/action@v1.2.0'
		);
	});
});

describe('Version', () => {
	it('User-Agent nutzt die Version aus package.json', async () => {
		const { VERSION, userAgent } = await import('../src/agent.ts');
		const { readFile } = await import('node:fs/promises');
		const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as {
			version: string;
		};
		expect(VERSION).toBe(pkg.version);
		expect(userAgent()).toContain(`ortskundig/${pkg.version}`);
	});
});
