import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	anredeName,
	bereinigePerson,
	liesBegrenzt,
	liesAlle,
	liesImpressum,
	wendeImpressumAn,
	werteAus
} from '../src/impressum.ts';
import { leereFirma } from '../src/typen.ts';

describe('werteAus', () => {
	it('liest verschleierte E-Mail, Telefon und mehrere Vertreter', () => {
		const text = [
			'Impressum',
			'Elektro Schmitz GmbH',
			'Vertreten durch:',
			'Thomas Schmitz und Anna Schmitz-Becker',
			'Tel.: 02173 / 12 34-5',
			'E-Mail: info (at) elektro-schmitz.de',
			'datenschutz@elektro-schmitz.de'
		].join('\n');
		expect(werteAus(text, 'https://www.elektro-schmitz.de/')).toEqual({
			email: 'info@elektro-schmitz.de',
			telefon: '02173 / 12 34-5',
			kontaktperson: 'Thomas Schmitz und Anna Schmitz-Becker'
		});
	});

	it('bevorzugt Adressen der eigenen Domain, aber nicht datenschutz@', () => {
		const text = 'Kontakt: agentur@webdesign.de\ndatenschutz@baeckerei.de\nkontakt@baeckerei.de';
		expect(werteAus(text, 'https://baeckerei.de').email).toBe('kontakt@baeckerei.de');
	});

	it.each([
		['Vertreten durch: Tchibo GmbH', ''],
		['Verantwortlich nach § 18 MStV: Digitale-Dienste-Gesetz', ''],
		['Geschäftsführer: Herr Dr. Roland Quinten', 'Dr. Roland Quinten'],
		['Inhaberin: Frau Maria Müller', 'Maria Müller'],
		['Inhaber: Clemens Böckel', 'Clemens Böckel']
	])('Kontaktperson aus „%s“', (text, erwartet) => {
		expect(werteAus(text, 'https://x.de').kontaktperson).toBe(erwartet);
	});
});

describe('liesImpressum', () => {
	let server: Server;
	let basis: string;
	const seiten: Record<string, string> = {
		'/a/': '<nav><a href="/a/rechtliches/impressum.html">Impressum</a></nav><p>Willkommen</p>',
		'/a/rechtliches/impressum.html':
			'<style>.x{}</style><h1>Impressum</h1><p>Angaben gemäß § 5 DDG</p><p>Inhaber: Thomas Schmitz</p><p>Telefon: 02173 1234</p>',
		'/b/': '<p>Bäckerei</p><footer>Inhaberin: Maria Müller &middot; info@mueller.de</footer>',
		'/c/': '<a href="/c/impressum">Impressum</a>',
		'/c/impressum': '<h1>Impressum</h1><p>Inhaber: Max Mustermann</p>'
	};
	const robotsTxt = 'User-agent: *\nDisallow: /gesperrt/\nDisallow: /c/impressum\n';

	beforeAll(async () => {
		server = createServer((req, res) => {
			if (req.url === '/robots.txt') {
				res.writeHead(200, { 'Content-Type': 'text/plain' });
				res.end(robotsTxt);
				return;
			}
			if (req.url === '/0-langsam/') {
				setTimeout(() => {
					res.writeHead(200, { 'Content-Type': 'text/html' });
					res.end('<p>spät</p>');
				}, 300);
				return;
			}
			const html = seiten[req.url ?? ''];
			res.writeHead(html ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' });
			res.end(html ? `<html><body>${html}</body></html>` : 'nicht gefunden');
		});
		await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
		basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});
	afterAll(() => server.close());

	it('folgt dem Impressum-Link', async () => {
		const r = await liesImpressum(`${basis}/a/`);
		expect(r).toMatchObject({
			impressum_status: 'ok',
			impressum_url: `${basis}/a/rechtliches/impressum.html`,
			kontaktperson: 'Thomas Schmitz',
			telefon: '02173 1234'
		});
	});

	it('nutzt die Startseite, wenn es keine Impressum-Seite gibt', async () => {
		const r = await liesImpressum(`${basis}/b/`);
		expect(r).toMatchObject({
			impressum_status: 'kein Impressum gefunden',
			kontaktperson: 'Maria Müller',
			email: 'info@mueller.de'
		});
	});

	it('beachtet robots.txt für Startseite und Impressum', async () => {
		expect(await liesImpressum(`${basis}/gesperrt/`)).toEqual({
			impressum_status: 'robots.txt verbietet Abruf'
		});
		// Impressum-Seite gesperrt: Startseite wird ausgewertet, Impressum nicht abgerufen.
		expect((await liesImpressum(`${basis}/c/`)).impressum_status).toBe('kein Impressum gefunden');
	});

	it('hört nach dem Zeitbudget auf und markiert den Rest', async () => {
		const erg = await liesAlle([`${basis}/0-langsam/`, `${basis}/a/`, `${basis}/b/`], {
			parallel: 1,
			budgetMs: 100
		});
		const status = [...erg.values()].map((r) => r.impressum_status);
		expect(status.filter((s) => s === 'nicht geprüft (Zeitlimit)')).toHaveLength(2);
	});

	it('meldet nicht erreichbare Websites', async () => {
		expect(await liesImpressum('http://127.0.0.1:9/')).toEqual({
			impressum_status: 'Website nicht erreichbar'
		});
	});
});

describe('bereinigePerson', () => {
	it.each([
		[
			'Rechtsanwälte Sabine Wegner-Ehninger und Thomas Wegner. Die Rechtsanwälte',
			'Sabine Wegner-Ehninger und Thomas Wegner'
		],
		['Ursula Frey Modistenmeisterin', 'Ursula Frey'],
		['Digital Growth & Customer Interaction', ''],
		['Herr Dr. Roland Quinten', 'Dr. Roland Quinten'],
		['Dr. med. Udo Stobbe', 'Dr. med. Udo Stobbe'],
		['Linda M. Ismail', 'Linda M. Ismail'],
		['Dr. med.dent. Irina Bertram-Weise', 'Dr. med.dent. Irina Bertram-Weise'],
		['Dipl.-Kfm. Hans-Michael Warner', 'Dipl.-Kfm. Hans-Michael Warner'],
		['Müller', ''],
		['Tchibo GmbH', '']
	])('„%s“ → „%s“', (roh, erwartet) => {
		expect(bereinigePerson(roh)).toBe(erwartet);
	});
});

describe('anredeName', () => {
	it.each([
		['Friedhelm Schaffrath, Renate Schaffrath, Michael Schoelling', 'Friedhelm Schaffrath'],
		['Jürgen Pauen und Tobias Pauen', 'Jürgen Pauen'],
		['Dr. med. Udo Stobbe', 'Dr. med. Udo Stobbe'],
		['', '']
	])('„%s“ → „%s“', (kontakt, erwartet) => {
		expect(anredeName(kontakt)).toBe(erwartet);
	});
});

describe('liesBegrenzt', () => {
	it('liest höchstens die erlaubte Menge und bricht den Rest ab', async () => {
		let abgebrochen = false;
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				controller.enqueue(new Uint8Array(1000).fill(65));
			},
			cancel() {
				abgebrochen = true;
			}
		});
		const bytes = await liesBegrenzt(new Response(stream), 2500);
		expect(bytes.length).toBe(2500);
		expect(abgebrochen).toBe(true);
	});

	it('liest kurze Antworten vollständig', async () => {
		expect(await liesBegrenzt(new Response('hallo'), 100)).toEqual(
			new TextEncoder().encode('hallo')
		);
	});
});

describe('wendeImpressumAn', () => {
	const firma = (
		name: string,
		website: string,
		extra: Partial<ReturnType<typeof leereFirma>> = {}
	) => ({
		...leereFirma(),
		name,
		website,
		...extra
	});

	it('füllt nur leere Felder und nennt die Quelle', () => {
		const lokal = firma('Bäcker', 'https://baecker.de', { telefon: '02173 1' });
		const kette = firma('REWE', 'https://rewe.de', { kette: 'REWE' });
		const ohne = firma('Kiosk', '');
		wendeImpressumAn(
			[lokal, kette, ohne],
			new Map([
				[
					'https://baecker.de',
					{
						impressum_status: 'ok',
						email: 'info@baecker.de',
						telefon: '0999',
						kontaktperson: 'Max Bäcker'
					}
				],
				['https://rewe.de', { impressum_status: 'ok', email: 'info@rewe.de' }]
			])
		);
		expect(lokal).toMatchObject({
			telefon: '02173 1',
			email: 'info@baecker.de',
			kontakt_quelle: 'OSM + Impressum'
		});
		expect(kette.kontakt_quelle).toBe('Impressum (Zentrale)');
		expect(ohne.kontakt_quelle).toBe('');
	});

	it('wertet eine von mehreren Filialen geteilte Website als Zentrale', () => {
		const filialen = [1, 2, 3].map((i) =>
			firma(`Filiale ${i}`, `https://www.kette.de/filiale-${i}`)
		);
		const erg = new Map(
			filialen.map((f) => [f.website, { impressum_status: 'ok' as const, email: 'info@kette.de' }])
		);
		wendeImpressumAn(filialen, erg);
		expect(filialen.map((f) => f.kontakt_quelle)).toEqual(Array(3).fill('Impressum (Zentrale)'));
	});
});
