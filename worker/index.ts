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
 */

/** Ausschnitt der R2-Schnittstelle, den der Worker nutzt. */
export interface R2ObjektInhalt {
	body: ReadableStream;
	size: number;
	httpEtag: string;
	httpMetadata?: { contentType?: string; contentDisposition?: string };
}
export interface R2Liste {
	objects: { key: string; size: number; uploaded: Date }[];
	truncated: boolean;
	cursor?: string;
}
export interface R2Speicher {
	get(key: string): Promise<R2ObjektInhalt | null>;
	list(optionen: { prefix?: string; cursor?: string }): Promise<R2Liste>;
}
export interface Env {
	LISTEN: R2Speicher;
	/** z. B. „meinverein.cloudflareaccess.com“ */
	ACCESS_TEAM_DOMAIN?: string;
	/** „Application Audience (AUD) Tag“ der Access-Anwendung */
	ACCESS_AUD?: string;
}

interface Jwk extends JsonWebKey {
	kid?: string;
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

const html = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function uebersicht(env: Env, praefix: string, email: string): Promise<Response> {
	const eintraege: R2Liste['objects'] = [];
	let cursor: string | undefined;
	do {
		const seite = await env.LISTEN.list({ prefix: praefix, cursor });
		eintraege.push(...seite.objects);
		cursor = seite.truncated ? seite.cursor : undefined;
	} while (cursor && eintraege.length < 5000);
	const zeilen = eintraege
		.sort((a, b) => b.key.localeCompare(a.key, 'de'))
		.map(
			(o) =>
				`<li><a href="/${o.key.split('/').map(encodeURIComponent).join('/')}">${html(o.key)}</a> <small>(${Math.ceil(o.size / 1024)} KB, ${o.uploaded.toISOString().slice(0, 10)})</small></li>`
		)
		.join('\n');
	const seite = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Listen</title></head>
<body style="font-family:system-ui,sans-serif;max-width:48rem;margin:2rem auto;padding:0 1rem">
<h1>Listen</h1><p>Angemeldet als ${html(email || 'unbekannt')}.</p>
<ul>${zeilen || '<li>Noch keine Dateien.</li>'}</ul>
<p><small>Erstellt mit <a href="https://github.com/sebiweise/ortskundig">ortskundig</a>. Daten: © OpenStreetMap-Mitwirkende, ODbL.</small></p></body></html>`;
	return new Response(seite, {
		headers: { ...SICHERHEIT, 'Content-Type': 'text/html; charset=utf-8' }
	});
}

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

		let pfad: string;
		try {
			pfad = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '');
		} catch {
			return antwort(400, 'Ungültige Adresse.');
		}
		if (pfad === '' || pfad.endsWith('/')) return uebersicht(env, pfad, email);

		const objekt = await env.LISTEN.get(pfad);
		if (!objekt) return antwort(404, 'Nicht gefunden.');
		const dateiname = pfad.split('/').at(-1) ?? 'datei';
		return new Response(request.method === 'HEAD' ? null : objekt.body, {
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
};
