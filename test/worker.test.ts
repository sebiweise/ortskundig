import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JahrDetails, Uebersicht } from '../worker/api-typen.ts';
import { markdown } from '../worker/app/src/lib/markdown.ts';
import worker, {
	type Env,
	type R2Speicher,
	leereSchluesselCache,
	pruefeToken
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
	const assets = {
		fetch: vi.fn(async (req: Request) => {
			const pfad = new URL(req.url).pathname;
			if (pfad === '/_/app/index.html') {
				return new Response('<!doctype html><div id="root"></div>', {
					headers: { 'Content-Type': 'text/html; charset=utf-8' }
				});
			}
			if (pfad === '/_/app/assets/index-abc.js') {
				return new Response('js', { headers: { 'Content-Type': 'text/javascript' } });
			}
			return new Response('fehlt', { status: 404 });
		})
	};
	const env: Env = { LISTEN: bucket, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ASSETS: assets };
	const api = async <T>(pfad: string) => {
		const res = await worker.fetch(anfrage(pfad, await token(gueltig())), env);
		expect(res.status).toBe(200);
		expect(res.headers.get('Content-Type')).toContain('application/json');
		expect(res.headers.get('Cache-Control')).toBe('private, no-store');
		return (await res.json()) as T;
	};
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

	it('liefert die Oberfläche für Seitenadressen aus, mit strenger CSP', async () => {
		const t = await token(gueltig());
		for (const pfad of [
			'/',
			'/_/jahr/haussammlung/2026',
			'/_/karte/haussammlung/2026',
			'/haussammlung/'
		]) {
			const res = await worker.fetch(anfrage(pfad, t), env);
			expect(res.status).toBe(200);
			expect(await res.text()).toContain('<div id="root">');
			const csp = res.headers.get('Content-Security-Policy') ?? '';
			expect(csp).toContain("script-src 'self'");
			expect(csp).toContain("connect-src 'self'");
			expect(csp).toContain("frame-ancestors 'none'");
			expect(res.headers.get('Cache-Control')).toBe('private, no-store');
		}
		const js = await worker.fetch(anfrage('/_/app/assets/index-abc.js', t), env);
		expect(await js.text()).toBe('js');
		expect(js.headers.get('Cache-Control')).toContain('private');
		expect((await worker.fetch(anfrage('/_/app/gibt-es-nicht.js', t), env)).status).toBe(404);
		expect((await worker.fetch(anfrage('/gibt/es/nicht.xlsx', t), env)).status).toBe(404);
		expect((await worker.fetch(anfrage('/_/sonstwas', t), env)).status).toBe(404);
	});

	it('liefert die Oberfläche nur mit Login aus und meldet fehlende Assets', async () => {
		assets.fetch.mockClear();
		for (const pfad of [
			'/',
			'/_/app/index.html',
			'/_/app/assets/index-abc.js',
			'/_/api/uebersicht'
		]) {
			expect((await worker.fetch(anfrage(pfad), env)).status).toBe(403);
		}
		expect(assets.fetch).not.toHaveBeenCalled();
		const ohneAssets: Env = { ...env, ASSETS: undefined };
		expect((await worker.fetch(anfrage('/', await token(gueltig())), ohneAssets)).status).toBe(503);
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

	it('gruppiert die Übersicht nach Jahren mit Kennzahlen, Dateien und Karte', async () => {
		const u = await api<Uebersicht>('/_/api/uebersicht');
		expect(u.email).toBe('kassierer@verein.de');
		expect(u.jahrgaenge.map((j) => j.titel)).toEqual(['Firmenliste 2026', 'haussammlung 2025']);
		const [j2026] = u.jahrgaenge;
		expect(j2026.lauf?.firmen).toBe(608);
		expect(j2026.lauf?.bezirke).toEqual({ Richrath: 300 });
		expect(j2026.karte).toBe(true);
		expect(j2026.bezirke).toBe(true);
		expect(j2026.erstellt).toBe('2026-12-20T17:00:00Z');
		// Nur Downloads: keine Kartendaten, kein lauf.json.
		expect(j2026.dateien.map((d) => d.art)).toEqual(['Excel-Liste', 'Bericht']);
		expect(u.weitere.map((d) => d.key)).toEqual(['haussammlung/aktuell.xlsx']);
		// Unterordner: nur dessen Inhalt; Präfix ohne Schrägstrich am Ende gibt es nicht.
		expect(
			(await api<Uebersicht>('/_/api/uebersicht?praefix=haussammlung%2F2025%2F')).jahrgaenge
		).toHaveLength(1);
		expect(
			(await worker.fetch(anfrage('/_/api/uebersicht?praefix=haus', await token(gueltig())), env))
				.status
		).toBe(404);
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
		expect((await worker.fetch(anfrage('/_/api/uebersicht', t), kaputt)).status).toBe(502);
		expect((await worker.fetch(anfrage('/x/aktuell.xlsx', t), kaputt)).status).toBe(502);
	});

	it('bietet den Bericht weiter zum Download an', async () => {
		const datei = await worker.fetch(
			anfrage('/haussammlung/2026/bericht.md', await token(gueltig())),
			env
		);
		expect(datei.headers.get('Content-Disposition')).toContain('attachment');
	});

	it('nennt die angemeldete Person für den Avatar', async () => {
		expect(await api<{ email: string }>('/_/api/ich')).toEqual({ email: 'kassierer@verein.de' });
		expect((await worker.fetch(anfrage('/_/api/ich'), env)).status).toBe(403);
	});

	it('liefert ein Jahr mit Bericht als Text, ohne erste Überschrift', async () => {
		const t = await token(gueltig());
		const j = await api<JahrDetails>('/_/api/jahr/haussammlung/2026');
		expect(j.titel).toBe('Firmenliste 2026');
		expect(j.bericht?.trimStart().startsWith('- Firmen gesamt')).toBe(true);
		expect(j.dateien.map((d) => d.key)).toContain('haussammlung/2026/Firmenliste 2026.xlsx');
		const ohne = await api<JahrDetails>('/_/api/jahr/haussammlung/2025');
		expect(ohne.bericht).toBeUndefined();
		expect((await worker.fetch(anfrage('/_/api/jahr/haussammlung/1999', t), env)).status).toBe(404);
		expect((await worker.fetch(anfrage('/_/api/jahr/haussammlung/2026'), env)).status).toBe(403);
	});

	it('erlaubt nur Lesen', async () => {
		expect((await worker.fetch(anfrage('/x', await token(gueltig()), 'DELETE'), env)).status).toBe(
			405
		);
	});
});

describe('markdown (Bericht)', () => {
	it('kennt Überschriften, Listen, Absätze, fett und code', () => {
		expect(markdown('### Neu\n- A – B 1\n- **C**\n\nText\nweiter `x`')).toEqual([
			{ art: 'ueberschrift', ebene: 3, inhalt: [{ art: 'text', text: 'Neu' }] },
			{
				art: 'liste',
				punkte: [[{ art: 'text', text: 'A – B 1' }], [{ art: 'fett', text: 'C' }]]
			},
			{
				art: 'absatz',
				inhalt: [
					{ art: 'text', text: 'Text weiter ' },
					{ art: 'code', text: 'x' }
				]
			}
		]);
	});

	it('liefert HTML und Links nur als Text', () => {
		const [liste] = markdown('- <img src=x onerror=alert(1)> [a](javascript:alert(1))');
		expect(liste).toEqual({
			art: 'liste',
			punkte: [[{ art: 'text', text: '<img src=x onerror=alert(1)> [a](javascript:alert(1))' }]]
		});
	});

	it('verlinkt nur openstreetmap.org, Kästchen werden normale Punkte', () => {
		const ziel = 'https://www.openstreetmap.org/#map=18/51.12800/6.96800';
		expect(markdown(`- [ ] Ring: 4 ([Karte](${ziel}))`)).toEqual([
			{
				art: 'liste',
				punkte: [
					[
						{ art: 'text', text: 'Ring: 4 (' },
						{ art: 'link', text: 'Karte', ziel },
						{ art: 'text', text: ')' }
					]
				]
			}
		]);
		for (const fremd of ['https://www.openstreetmap.org.boese.de/', 'https://boese.de/']) {
			const text = `[a](${fremd})`;
			expect(markdown(text)).toEqual([{ art: 'absatz', inhalt: [{ art: 'text', text }] }]);
		}
	});
});
