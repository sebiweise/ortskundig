import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import worker, {
	kartenseite,
	type Env,
	type R2Speicher,
	leereSchluesselCache,
	markdownZuHtml,
	pruefeToken,
	VERSION
} from '../worker/index.ts';

const TEAM = 'verein.cloudflareaccess.com';
const AUD = 'aud-1234';
const b64url = (daten: Uint8Array | string) =>
	Buffer.from(daten).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

let privat: CryptoKey;
let oeffentlichJwk: JsonWebKey & { kid: string };
let fremderPrivat: CryptoKey;

async function schluesselpaar() {
	return crypto.subtle.generateKey(
		{
			name: 'RSASSA-PKCS1-v1_5',
			modulusLength: 2048,
			publicExponent: new Uint8Array([1, 0, 1]),
			hash: 'SHA-256'
		},
		true,
		['sign', 'verify']
	);
}

async function token(
	inhalt: Record<string, unknown>,
	{ key = privat, kid = 'k1', alg = 'RS256' } = {}
) {
	const kopf = b64url(JSON.stringify({ alg, kid, typ: 'JWT' }));
	const nutz = b64url(JSON.stringify(inhalt));
	const sig = await crypto.subtle.sign(
		'RSASSA-PKCS1-v1_5',
		key,
		new TextEncoder().encode(`${kopf}.${nutz}`)
	);
	return `${kopf}.${nutz}.${b64url(new Uint8Array(sig))}`;
}

const jetzt = Math.floor(Date.now() / 1000);
const gueltig = () => ({
	iss: `https://${TEAM}`,
	aud: [AUD],
	exp: jetzt + 600,
	nbf: jetzt - 10,
	email: 'kassierer@verein.de'
});

const certs = vi.fn(async (url: string | URL | Request) => {
	expect(String(url)).toBe(`https://${TEAM}/cdn-cgi/access/certs`);
	return new Response(JSON.stringify({ keys: [oeffentlichJwk] }));
});

beforeAll(async () => {
	const paar = await schluesselpaar();
	privat = paar.privateKey;
	oeffentlichJwk = { ...(await crypto.subtle.exportKey('jwk', paar.publicKey)), kid: 'k1' };
	fremderPrivat = (await schluesselpaar()).privateKey;
});
beforeEach(() => {
	leereSchluesselCache();
	certs.mockClear();
});

describe('pruefeToken', () => {
	const pruefe = async (t: string) => pruefeToken(t, TEAM, AUD, certs as unknown as typeof fetch);

	it('akzeptiert ein gültiges Token und liefert die E-Mail', async () => {
		expect(await pruefe(await token(gueltig()))).toBe('kassierer@verein.de');
	});

	it.each([
		['fremde Anwendung (aud)', { aud: ['andere'] }],
		['falscher Aussteller', { iss: 'https://boese.cloudflareaccess.com' }],
		['abgelaufen', { exp: jetzt - 1 }],
		['noch nicht gültig', { nbf: jetzt + 3600 }],
		['ohne Ablaufdatum', { exp: undefined }]
	])('lehnt ab: %s', async (_, aenderung) => {
		expect(await pruefe(await token({ ...gueltig(), ...aenderung }))).toBeUndefined();
	});

	it('lehnt fremde Signaturen, falsche Algorithmen und Unsinn ab', async () => {
		expect(await pruefe(await token(gueltig(), { key: fremderPrivat }))).toBeUndefined();
		const [k, n, s] = (await token(gueltig())).split('.');
		const kopfNone = b64url(JSON.stringify({ alg: 'none', kid: 'k1' }));
		expect(await pruefe(`${kopfNone}.${n}.${s}`)).toBeUndefined();
		expect(
			await pruefe(`${k}.${b64url(JSON.stringify({ ...gueltig(), aud: [AUD, 'x'] }))}.${s}`)
		).toBeUndefined();
		expect(await pruefe('kein.token')).toBeUndefined();
		expect(await pruefe('a.b.c')).toBeUndefined();
	});

	it('cacht die Schlüssel und lädt bei unbekannter kid höchstens einmal pro Minute nach', async () => {
		const zeit = Date.now();
		const pruefeUm = async (t: string, ms: number) =>
			pruefeToken(t, TEAM, AUD, certs as unknown as typeof fetch, zeit + ms);
		await pruefeUm(await token(gueltig()), 0);
		await pruefeUm(await token(gueltig()), 1000);
		expect(certs).toHaveBeenCalledTimes(1);
		// Direkt nach dem Laden: keine erneute Anfrage, auch nicht für eine unbekannte kid.
		expect(await pruefeUm(await token(gueltig(), { kid: 'unbekannt' }), 2000)).toBeUndefined();
		expect(certs).toHaveBeenCalledTimes(1);
		// Nach über einer Minute darf eine unbekannte kid (rotierter Schlüssel) nachladen.
		expect(await pruefeUm(await token(gueltig(), { kid: 'unbekannt' }), 61_000)).toBeUndefined();
		expect(certs).toHaveBeenCalledTimes(2);
	});
});

describe('Worker', () => {
	const dateien: Record<string, string> = {
		'haussammlung/aktuell.xlsx': 'xlsx-inhalt',
		'haussammlung/2026/Firmenliste 2026.xlsx': 'liste-2026',
		'haussammlung/2026/lauf.json': JSON.stringify({
			titel: 'Firmenliste',
			jahr: 2026,
			erstellt: '2026-12-20T17:00:00Z',
			firmen: 608,
			neu: 12,
			weggefallen: 3,
			mit_email: 300,
			prioritaet_a: 40,
			bezirke: { Richrath: 300 }
		}),
		'haussammlung/2026/karte.geojson': '{"type":"FeatureCollection","features":[]}',
		'haussammlung/2026/bezirke.geojson': '{"type":"FeatureCollection","features":[]}',
		'haussammlung/2026/bericht.md':
			'## Firmenliste 2026\n\n- Firmen gesamt: **608**\n- Neu: <script>x</script>\n\nDateien: `data/2026/`\n',
		'haussammlung/2025/Firmenliste 2025.xlsx': 'liste-2025'
	};
	const bucket: R2Speicher = {
		async get(key) {
			const inhalt = dateien[key];
			return inhalt === undefined
				? null
				: {
						body: new Response(inhalt).body as ReadableStream,
						size: inhalt.length,
						httpEtag: '"e"',
						httpMetadata: { contentType: 'application/x-test' }
					};
		},
		async list({ prefix = '' }) {
			return {
				objects: Object.keys(dateien)
					.filter((k) => k.startsWith(prefix))
					.map((key) => ({ key, size: 10, uploaded: new Date('2026-08-01') })),
				truncated: false
			};
		}
	};
	const env: Env = { LISTEN: bucket, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD };
	const anfrage = (pfad: string, t?: string, method = 'GET') =>
		new Request(`https://listen.verein.workers.dev${pfad}`, {
			method,
			headers: t ? { 'Cf-Access-Jwt-Assertion': t } : {}
		});

	beforeEach(() => vi.stubGlobal('fetch', certs));

	it('verweigert alles, solange Access nicht eingerichtet ist', async () => {
		const res = await worker.fetch(anfrage('/haussammlung/aktuell.xlsx', await token(gueltig())), {
			LISTEN: bucket
		});
		expect(res.status).toBe(503);
	});

	it('verweigert Anfragen ohne oder mit ungültigem Login', async () => {
		expect((await worker.fetch(anfrage('/haussammlung/aktuell.xlsx'), env)).status).toBe(403);
		const fremd = await token(gueltig(), { key: fremderPrivat });
		expect((await worker.fetch(anfrage('/haussammlung/aktuell.xlsx', fremd), env)).status).toBe(
			403
		);
	});

	it('liefert Dateien mit Login aus, ohne Zwischenspeicherung', async () => {
		const res = await worker.fetch(
			anfrage('/haussammlung/2026/Firmenliste%202026.xlsx', await token(gueltig())),
			env
		);
		expect(res.status).toBe(200);
		expect(await res.text()).toBe('liste-2026');
		expect(res.headers.get('Cache-Control')).toBe('private, no-store');
		expect(res.headers.get('Content-Type')).toBe('application/x-test');
		expect(res.headers.get('Content-Disposition')).toContain('Firmenliste%202026.xlsx');
	});

	it('zeigt eine Übersicht und meldet fehlende Dateien', async () => {
		const t = await token(gueltig());
		const uebersicht = await worker.fetch(anfrage('/', t), env);
		expect(uebersicht.headers.get('Content-Type')).toContain('text/html');
		const html = await uebersicht.text();
		expect(html).toContain('href="/haussammlung/2026/Firmenliste%202026.xlsx"');
		expect(html).toContain('kassierer@verein.de');
		expect((await worker.fetch(anfrage('/gibt/es/nicht.xlsx', t), env)).status).toBe(404);
	});

	it('antwortet auf kaputte Adressen mit 400 statt abzustürzen', async () => {
		expect((await worker.fetch(anfrage('/%E0%A4%A', await token(gueltig())), env)).status).toBe(
			400
		);
	});

	it('liefert nichts aus, wenn die Access-Schlüssel nicht abrufbar sind', async () => {
		leereSchluesselCache();
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('down', { status: 502 }))
		);
		const res = await worker.fetch(
			anfrage('/haussammlung/aktuell.xlsx', await token(gueltig())),
			env
		);
		expect(res.status).toBe(503);
	});

	it('gruppiert die Übersicht nach Jahren mit Kennzahlen und Karte', async () => {
		const html = await (await worker.fetch(anfrage('/', await token(gueltig())), env)).text();
		expect(html.indexOf('Firmenliste 2026')).toBeLessThan(html.indexOf('haussammlung 2025'));
		expect(html).toContain('<b>608</b> Firmen');
		expect(html).toContain('Richrath: 300');
		expect(html).toContain('href="/_/karte/haussammlung/2026"');
		expect(html).toContain('href="/haussammlung/aktuell.xlsx"');
	});

	it('zeigt die Karte mit Nonce und eingeschränkter CSP', async () => {
		const res = await worker.fetch(
			anfrage('/_/karte/haussammlung/2026', await token(gueltig())),
			env
		);
		const csp = res.headers.get('Content-Security-Policy') ?? '';
		const nonce = /'nonce-([a-f0-9]+)'/.exec(csp)?.[1];
		expect(nonce).toBeTruthy();
		expect(await res.text()).toContain(`<script nonce="${nonce}">`);
		expect(csp).toContain("connect-src 'self'");
		expect((await worker.fetch(anfrage('/_/karte/x', await token(gueltig())), env)).status).toBe(
			404
		);
		expect((await worker.fetch(anfrage('/_/karte/haussammlung/2026'), env)).status).toBe(403);
	});

	it('liefert ohne Quelle nichts aus und meldet Ausfälle der Quelle mit 502', async () => {
		const t = await token(gueltig());
		const ohneQuelle: Env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD };
		expect((await worker.fetch(anfrage('/', t), ohneQuelle)).status).toBe(503);
		const kaputt: Env = {
			...ohneQuelle,
			LISTEN: {
				get: () => Promise.reject(new Error('weg')),
				list: () => Promise.reject(new Error('weg'))
			}
		};
		expect((await worker.fetch(anfrage('/', t), kaputt)).status).toBe(502);
		expect((await worker.fetch(anfrage('/x/aktuell.xlsx', t), kaputt)).status).toBe(502);
	});

	it('zeigt die Version im Footer', async () => {
		const html = await kartenseite('haussammlung', '2026').text();
		expect(VERSION).toMatch(/^\d+\.\d+\.\d+/);
		expect(html).toContain('>v' + VERSION + '</a>');
	});

	it('baut ein gültiges Kartenskript mit Bezirken und grauer Abdeckung', async () => {
		const html = await kartenseite('haussammlung', '2026').text();
		const skript = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
		expect(() => new Function(skript)).not.toThrow();
		expect(skript).toContain('Außerhalb grau');
		expect(html).toContain('data-bezirke="/haussammlung/2026/bezirke.geojson"');
		expect(html).toContain('href="/_/jahr/haussammlung/2026"');
	});

	it('verlinkt die Jahresseite und bietet den Bericht weiter zum Download an', async () => {
		const html = await (await worker.fetch(anfrage('/', await token(gueltig())), env)).text();
		expect(html).toContain('href="/_/jahr/haussammlung/2026"');
		expect(html).toContain('href="/haussammlung/2026/bericht.md"');
		const datei = await worker.fetch(
			anfrage('/haussammlung/2026/bericht.md', await token(gueltig())),
			env
		);
		expect(datei.headers.get('Content-Disposition')).toContain('attachment');
	});

	it('zeigt den Bericht als Jahresseite, maskiert HTML und schützt sie wie alles andere', async () => {
		const t = await token(gueltig());
		const res = await worker.fetch(anfrage('/_/jahr/haussammlung/2026', t), env);
		expect(res.status).toBe(200);
		expect(res.headers.get('Content-Type')).toContain('text/html');
		expect(res.headers.get('Cache-Control')).toBe('private, no-store');
		expect(res.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
		const html = await res.text();
		expect(html).toContain('<h1>Firmenliste 2026</h1>');
		expect(html).toContain('<li>Firmen gesamt: <strong>608</strong></li>');
		expect(html).toContain('<code>data/2026/</code>');
		expect(html).not.toContain('<script>');
		expect(html).toContain('href="/haussammlung/2026/bericht.md"');
		expect(html).toContain('href="/haussammlung/2026/Firmenliste%202026.xlsx"');
		expect(html).toContain('href="/_/karte/haussammlung/2026"');
		// Kartendaten sind keine Downloads.
		expect(html).not.toContain('.geojson');
		// Ohne Bericht: Kennzahlen statt Text; unbekanntes Jahr: 404; ohne Login: 403.
		const ohne = await (await worker.fetch(anfrage('/_/jahr/haussammlung/2025', t), env)).text();
		expect(ohne).toContain('keinen Bericht');
		expect((await worker.fetch(anfrage('/_/jahr/haussammlung/1999', t), env)).status).toBe(404);
		expect((await worker.fetch(anfrage('/_/jahr/haussammlung/2026'), env)).status).toBe(403);
	});

	it('erlaubt nur Lesen', async () => {
		expect((await worker.fetch(anfrage('/x', await token(gueltig()), 'DELETE'), env)).status).toBe(
			405
		);
	});
});

describe('markdownZuHtml', () => {
	it('kennt Überschriften, Listen, Absätze, fett und code', () => {
		expect(markdownZuHtml('### Neu\n- A – B 1\n- **C**\n\nText\nweiter `x`')).toBe(
			'<h3>Neu</h3>\n<ul><li>A – B 1</li><li><strong>C</strong></li></ul>\n<p>Text weiter <code>x</code></p>'
		);
	});

	it('lässt kein HTML und keine Links durch', () => {
		const aus = markdownZuHtml('- <img src=x onerror=alert(1)> [a](javascript:alert(1)) `<b>`');
		expect(aus).not.toMatch(/<img|<b>|href/);
		expect(aus).toContain('&#60;img');
	});
});
