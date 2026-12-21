/**
 * ortskundig-Worker: liefert die Listen aus einem R2-Bucket aus – nur an Personen, die sich über
 * Cloudflare Access angemeldet haben. Gedacht für workers.dev-Adressen, wenn keine eigene Domain
 * vor dem Bucket liegt.
 *
 * Sicherheit:
 * - Ohne ACCESS_TEAM_DOMAIN und ACCESS_AUD liefert der Worker nichts aus (503).
 * - Jede Anfrage braucht ein gültiges Access-Token (Header Cf-Access-Jwt-Assertion): Signatur
 *   RS256 mit den öffentlichen Schlüsseln des Access-Teams, passender Aussteller, passende
 *   Anwendung (aud), nicht abgelaufen. Damit bleibt die Liste geschützt, selbst wenn Access
 *   versehentlich abgeschaltet wird.
 * - Keine Zwischenspeicherung (Cache-Control: private, no-store).
 * - Die Oberfläche (React, worker/app) liegt als Assets unter /_/app/ und wird nur hier, nach der
 *   Login-Prüfung, ausgeliefert (assets.run_worker_first). Sie lädt ihre Daten aus /_/api/….
 */

import type { Datei, Ich, JahrDetails, Jahrgang, LaufInfo, Uebersicht } from './api-typen.ts';
import { githubSpeicher } from './github.ts';

/** Ausschnitt der R2-Schnittstelle, den der Worker nutzt. */
export interface R2ObjektInhalt {
	body: ReadableStream;
	size: number;
	httpEtag: string;
	httpMetadata?: { contentType?: string; contentDisposition?: string };
}
export interface R2Liste {
	objects: { key: string; size: number; uploaded?: Date }[];
	truncated: boolean;
	cursor?: string;
}
export interface R2Speicher {
	get(key: string): Promise<R2ObjektInhalt | null>;
	list(optionen: { prefix?: string; cursor?: string }): Promise<R2Liste>;
}
export interface Env {
	/** R2-Bucket – entfällt, wenn die Dateien per GitHub-App aus dem Repo kommen. */
	LISTEN?: R2Speicher;
	/** Quelle GitHub: App-ID, privater Schlüssel (Secret), Repo „besitzer/name“, Branch, Ordner. */
	GITHUB_APP_ID?: string;
	GITHUB_APP_SCHLUESSEL?: string;
	GITHUB_REPO?: string;
	GITHUB_REF?: string;
	GITHUB_VERZEICHNIS?: string;
	/** z. B. „meinverein.cloudflareaccess.com“ */
	ACCESS_TEAM_DOMAIN?: string;
	/** „Application Audience (AUD) Tag“ der Access-Anwendung */
	ACCESS_AUD?: string;
	/** Gebaute Oberfläche (worker/app/dist); wird nur über den Worker ausgeliefert (run_worker_first). */
	ASSETS?: { fetch(request: Request): Promise<Response> };
}

interface Jwk extends JsonWebKey {
	kid?: string;
}

/** GitHub, wenn eingerichtet, sonst R2; ohne beides gibt es nichts auszuliefern. */
function speicher(env: Env): R2Speicher | undefined {
	if (env.GITHUB_APP_ID && env.GITHUB_APP_SCHLUESSEL && env.GITHUB_REPO) {
		return githubSpeicher({
			appId: env.GITHUB_APP_ID,
			schluessel: env.GITHUB_APP_SCHLUESSEL,
			repo: env.GITHUB_REPO,
			ref: env.GITHUB_REF || 'main',
			verzeichnis: env.GITHUB_VERZEICHNIS || '.'
		});
	}
	return env.LISTEN;
}

const SCHLUESSEL_TTL_MS = 60 * 60 * 1000;
/** Mindestabstand für erzwungenes Nachladen (unbekannte kid), damit Tokens mit erfundener
 * kid den Schlüsseldienst nicht bei jeder Anfrage treffen. */
const NACHLADEN_SPERRE_MS = 60 * 1000;
let schluesselCache: { team: string; keys: Jwk[]; bis: number; geladen: number } | undefined;

function base64url(text: string): Uint8Array<ArrayBuffer> {
	const b64 = text
		.replace(/-/g, '+')
		.replace(/_/g, '/')
		.padEnd(Math.ceil(text.length / 4) * 4, '=');
	return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function jsonTeil(text: string): Record<string, unknown> {
	return JSON.parse(new TextDecoder().decode(base64url(text))) as Record<string, unknown>;
}

async function schluessel(
	team: string,
	holen: typeof fetch,
	jetzt: number,
	neu = false
): Promise<Jwk[]> {
	const cache = schluesselCache?.team === team ? schluesselCache : undefined;
	if (cache && cache.bis > jetzt && (!neu || jetzt - cache.geladen < NACHLADEN_SPERRE_MS)) {
		return cache.keys;
	}
	const res = await holen(`https://${team}/cdn-cgi/access/certs`);
	if (!res.ok) throw new Error(`Access-Schlüssel nicht abrufbar (HTTP ${res.status})`);
	const { keys } = (await res.json()) as { keys: Jwk[] };
	schluesselCache = { team, keys, bis: jetzt + SCHLUESSEL_TTL_MS, geladen: jetzt };
	return keys;
}

/** Nur für Tests: Schlüssel-Cache leeren. */
export function leereSchluesselCache(): void {
	schluesselCache = undefined;
}

/** Prüft ein Cloudflare-Access-Token vollständig. Liefert die E-Mail oder undefined. */
export async function pruefeToken(
	token: string,
	team: string,
	aud: string,
	holen: typeof fetch = fetch,
	jetzt = Date.now()
): Promise<string | undefined> {
	const teile = token.split('.');
	if (teile.length !== 3) return undefined;
	let kopf: Record<string, unknown>;
	let inhalt: Record<string, unknown>;
	try {
		kopf = jsonTeil(teile[0]);
		inhalt = jsonTeil(teile[1]);
	} catch {
		return undefined;
	}
	if (kopf.alg !== 'RS256' || typeof kopf.kid !== 'string') return undefined;

	// Unbekannte kid: Schlüssel einmal neu laden (Access rotiert sie regelmäßig).
	let jwk = (await schluessel(team, holen, jetzt)).find((k) => k.kid === kopf.kid);
	jwk ??= (await schluessel(team, holen, jetzt, true)).find((k) => k.kid === kopf.kid);
	if (!jwk) return undefined;

	const reinesJwk: Jwk = { ...jwk };
	delete reinesJwk.kid;
	const key = await crypto.subtle.importKey(
		'jwk',
		reinesJwk,
		{ name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
		false,
		['verify']
	);
	const gueltig = await crypto.subtle.verify(
		'RSASSA-PKCS1-v1_5',
		key,
		base64url(teile[2]),
		new TextEncoder().encode(`${teile[0]}.${teile[1]}`)
	);
	if (!gueltig) return undefined;

	const auds = Array.isArray(inhalt.aud) ? inhalt.aud : [inhalt.aud];
	const sekunden = jetzt / 1000;
	if (inhalt.iss !== `https://${team}`) return undefined;
	if (!auds.includes(aud)) return undefined;
	if (typeof inhalt.exp !== 'number' || inhalt.exp <= sekunden) return undefined;
	if (typeof inhalt.nbf === 'number' && inhalt.nbf > sekunden + 60) return undefined;
	return typeof inhalt.email === 'string' ? inhalt.email : '';
}

const SICHERHEIT = {
	'Cache-Control': 'private, no-store',
	'X-Robots-Tag': 'noindex, nofollow',
	'X-Content-Type-Options': 'nosniff',
	'Referrer-Policy': 'no-referrer'
};

function antwort(status: number, text: string): Response {
	return new Response(text, {
		status,
		headers: { ...SICHERHEIT, 'Content-Type': 'text/plain; charset=utf-8' }
	});
}

function json(daten: unknown, status = 200): Response {
	return new Response(JSON.stringify(daten), {
		status,
		headers: { ...SICHERHEIT, 'Content-Type': 'application/json; charset=utf-8' }
	});
}

const DATEIART: [RegExp, string][] = [
	[/\.xlsx$/, 'Excel-Liste'],
	[/serienbrief\.csv$/, 'Serienbrief (Word)'],
	[/bericht\.md$/, 'Bericht'],
	[/vorschlaege\.csv$/, 'Vorschläge']
];

const dateiInfo = (d: R2Liste['objects'][number]): Datei => ({
	key: d.key,
	name: d.key.split('/').at(-1) ?? d.key,
	art: DATEIART.find(([re]) => re.test(d.key))?.[1],
	groesse: d.size,
	hochgeladen: d.uploaded?.toISOString()
});

async function leseLauf(
	speicherort: R2Speicher,
	dateien: R2Liste['objects']
): Promise<LaufInfo | undefined> {
	const laufDatei = dateien.find((d) => d.key.endsWith('/lauf.json'));
	if (!laufDatei) return undefined;
	try {
		return (await new Response((await speicherort.get(laufDatei.key))?.body).json()) as LaufInfo;
	} catch {
		return {};
	}
}

/** Ein Jahr einer Liste: Kennzahlen aus lauf.json und die Dateien zum Herunterladen. */
async function jahrgang(
	speicherort: R2Speicher,
	liste: string,
	jahr: string,
	dateien: R2Liste['objects']
): Promise<Jahrgang> {
	const lauf = await leseLauf(speicherort, dateien);
	const hat = (name: string) => dateien.some((d) => d.key.endsWith(`/${name}`));
	return {
		liste,
		jahr,
		titel: `${lauf?.titel ?? liste} ${jahr}`,
		erstellt: lauf?.erstellt ?? dateien[0]?.uploaded?.toISOString(),
		lauf,
		// Nur bekannte Dateiarten; Kartendaten und lauf.json sind keine Downloads.
		dateien: dateien.map(dateiInfo).filter((d) => d.art),
		karte: hat('karte.geojson'),
		bezirke: hat('bezirke.geojson')
	};
}

/**
 * Übersicht: je Liste und Jahr Kennzahlen und Dateien, neueste Jahre zuerst. Dateien außerhalb
 * von <liste>/<jahr>/ stehen unter „weitere“.
 */
async function uebersicht(
	speicherort: R2Speicher,
	praefix: string,
	email: string
): Promise<Uebersicht> {
	const eintraege: R2Liste['objects'] = [];
	let cursor: string | undefined;
	do {
		const teil = await speicherort.list({ prefix: praefix, cursor });
		eintraege.push(...teil.objects);
		cursor = teil.truncated ? teil.cursor : undefined;
	} while (cursor && eintraege.length < 5000);

	const gruppen = new Map<string, { liste: string; jahr: string; dateien: R2Liste['objects'] }>();
	const weitere: R2Liste['objects'] = [];
	for (const o of eintraege) {
		const m = /^(.*)\/(\d{4})\/[^/]+$/.exec(o.key);
		if (!m) {
			weitere.push(o);
			continue;
		}
		const g = gruppen.get(`${m[1]}/${m[2]}`) ?? { liste: m[1], jahr: m[2], dateien: [] };
		g.dateien.push(o);
		gruppen.set(`${m[1]}/${m[2]}`, g);
	}
	const sortiert = [...gruppen.values()]
		.sort((a, b) => a.liste.localeCompare(b.liste, 'de') || b.jahr.localeCompare(a.jahr))
		.slice(0, 30);
	return {
		email,
		jahrgaenge: await Promise.all(
			sortiert.map((g) => jahrgang(speicherort, g.liste, g.jahr, g.dateien))
		),
		weitere: weitere.sort((a, b) => a.key.localeCompare(b.key, 'de')).map(dateiInfo)
	};
}

const BERICHT_MAX = 512 * 1024;

/** Ein Jahr mit bericht.md als Text; undefined, wenn es das Jahr nicht gibt. */
async function jahrDetails(
	speicherort: R2Speicher,
	liste: string,
	jahr: string
): Promise<JahrDetails | undefined> {
	const { objects: dateien } = await speicherort.list({ prefix: `${liste}/${jahr}/` });
	if (!dateien.length) return undefined;
	const details: JahrDetails = await jahrgang(speicherort, liste, jahr, dateien);
	const berichtDatei = dateien.find((d) => d.key.endsWith('/bericht.md'));
	if (berichtDatei && berichtDatei.size <= BERICHT_MAX) {
		const objekt = await speicherort.get(berichtDatei.key);
		if (objekt) {
			let bericht = await new Response(objekt.body).text();
			// Die erste Überschrift („## Firmenliste 2026“) wird zum Titel der Seite.
			const erste = /^\s*#{1,6}\s+(.*)\n?/.exec(bericht);
			if (erste?.[1].trim()) {
				details.titel = erste[1].trim();
				bericht = bericht.slice(erste[0].length);
			}
			details.bericht = bericht;
		}
	}
	return details;
}

/**
 * CSP der Oberfläche: Skripte und Styles nur vom Worker selbst (Leaflet setzt Inline-Styles),
 * Kacheln von OpenStreetMap, Daten nur vom Worker.
 */
const APP_CSP =
	"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/** Datei der Oberfläche (worker/app) aus den Assets – erst nach geprüftem Login. */
async function oberflaeche(env: Env, request: Request, pfad: string): Promise<Response> {
	if (!env.ASSETS) {
		return antwort(
			503,
			'Oberfläche fehlt – bitte den Worker mit der Action „worker“ neu deployen.'
		);
	}
	const res = await env.ASSETS.fetch(
		new Request(new URL(`/${pfad}`, request.url), { method: request.method })
	);
	if (!res.ok) return antwort(res.status === 404 ? 404 : 502, 'Nicht gefunden.');
	const headers = new Headers(res.headers);
	for (const [k, v] of Object.entries(SICHERHEIT)) headers.set(k, v);
	if (pfad.startsWith('_/app/assets/')) {
		// Dateinamen enthalten einen Hash; nur der Browser darf sie zwischenspeichern.
		headers.set('Cache-Control', 'private, max-age=31536000, immutable');
	}
	if ((headers.get('Content-Type') ?? '').includes('text/html')) {
		headers.set('Content-Security-Policy', APP_CSP);
		// Die OSM-Kachelserver verlangen einen Referer; übertragen wird nur die Adresse des Workers.
		headers.set('Referrer-Policy', 'strict-origin');
	}
	return new Response(request.method === 'HEAD' ? null : res.body, {
		status: res.status,
		headers
	});
}

/**
 * API (/_/api/…) und Dateien aus der Quelle – erst nach geprüftem Login aufrufen. Die lokale
 * Vorschau (pnpm app:dev) nutzt dieselbe Funktion mit Dateien von der Platte.
 */
export async function daten(
	quelle: R2Speicher,
	pfad: string,
	url: URL,
	email: string,
	head = false
): Promise<Response> {
	const jahr = /^_\/api\/jahr\/(.+)\/(\d{4})$/.exec(pfad);
	const praefix = url.searchParams.get('praefix') ?? '';
	let objekt: R2ObjektInhalt | null;
	try {
		if (pfad === '_/api/ich') return json({ email } satisfies Ich);
		if (pfad === '_/api/uebersicht' && (praefix === '' || praefix.endsWith('/'))) {
			return json(await uebersicht(quelle, praefix, email));
		}
		if (jahr) {
			const details = await jahrDetails(quelle, jahr[1], jahr[2]);
			return details ? json(details) : antwort(404, 'Nicht gefunden.');
		}
		if (pfad.startsWith('_/')) return antwort(404, 'Nicht gefunden.');
		objekt = await quelle.get(pfad);
	} catch (e) {
		console.error((e as Error).message);
		// Nur angemeldete Personen sehen den Grund; er enthält keine Geheimnisse.
		return antwort(
			502,
			`Die Listen sind gerade nicht abrufbar. Bitte später erneut versuchen.\n\nGrund: ${(e as Error).message}`
		);
	}
	if (!objekt) return antwort(404, 'Nicht gefunden.');
	const dateiname = pfad.split('/').at(-1) ?? 'datei';
	return new Response(head ? null : objekt.body, {
		headers: {
			...SICHERHEIT,
			'Content-Type': objekt.httpMetadata?.contentType ?? 'application/octet-stream',
			'Content-Disposition':
				objekt.httpMetadata?.contentDisposition ??
				`attachment; filename*=UTF-8''${encodeURIComponent(dateiname)}`,
			'Content-Length': String(objekt.size),
			ETag: objekt.httpEtag
		}
	});
}

/** Adressen, unter denen die Oberfläche eine Seite zeigt. */
const SEITE = /^(?:|.*\/|_\/(?:jahr|karte)\/.+\/\d{4})$/;

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		if (request.method !== 'GET' && request.method !== 'HEAD')
			return antwort(405, 'Nur Lesen erlaubt.');
		if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) {
			return antwort(
				503,
				'Noch nicht eingerichtet: Cloudflare Access fehlt (ACCESS_TEAM_DOMAIN, ACCESS_AUD).'
			);
		}
		const token = request.headers.get('Cf-Access-Jwt-Assertion');
		let email: string | undefined;
		try {
			email = token ? await pruefeToken(token, env.ACCESS_TEAM_DOMAIN, env.ACCESS_AUD) : undefined;
		} catch {
			// Schlüsseldienst von Access nicht erreichbar: lieber nichts ausliefern.
			return antwort(503, 'Login kann gerade nicht geprüft werden. Bitte später erneut versuchen.');
		}
		if (email === undefined) return antwort(403, 'Kein gültiger Login.');
		const quelle = speicher(env);
		if (!quelle) {
			return antwort(503, 'Noch nicht eingerichtet: weder R2-Bucket noch GitHub-App konfiguriert.');
		}

		let url: URL;
		let pfad: string;
		try {
			url = new URL(request.url);
			pfad = decodeURIComponent(url.pathname).replace(/^\/+/, '');
		} catch {
			return antwort(400, 'Ungültige Adresse.');
		}
		if (pfad.startsWith('_/app/')) return oberflaeche(env, request, pfad);
		if (!pfad.startsWith('_/api/') && SEITE.test(pfad)) {
			return oberflaeche(env, request, '_/app/index.html');
		}
		return daten(quelle, pfad, url, email, request.method === 'HEAD');
	}
};
