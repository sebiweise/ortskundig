/**
 * Quelle „GitHub“ für den Worker: liest die Jahreslisten direkt aus `data/` im Repo des Vereins,
 * über eine GitHub-App mit „Contents: Read-only“ nur für dieses Repo. Kein R2 nötig.
 *
 * Ausgeliefert werden ausschließlich Dateien in `data/<jahr>/` mit bekannten Endungen –
 * nie `ergaenzungen.csv`, die Config oder anderes aus dem Repo, auch wenn die App es lesen könnte.
 * Adressen wie bei R2: `/<repo-name>/<jahr>/<datei>` und `/<repo-name>/aktuell.xlsx`.
 */
import type { R2Liste, R2ObjektInhalt, R2Speicher } from './index.ts';

export interface GithubKonfig {
	appId: string;
	/** Privater Schlüssel der App (PEM, „BEGIN RSA PRIVATE KEY“ oder „BEGIN PRIVATE KEY“). */
	schluessel: string;
	/** „besitzer/name“ */
	repo: string;
	ref: string;
	/** Ordner im Repo mit data/ („.“ = oberste Ebene). */
	verzeichnis: string;
}

const API = 'https://api.github.com';
const ENDUNGEN: Record<string, string> = {
	xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	csv: 'text/csv; charset=utf-8',
	md: 'text/markdown; charset=utf-8',
	geojson: 'application/geo+json',
	json: 'application/json'
};
const DATEI = /^[^/\\]+\.(xlsx|csv|md|geojson|json)$/;

function b64(bytes: Uint8Array): string {
	let s = '';
	for (const b of bytes) s += String.fromCharCode(b);
	return btoa(s);
}
const b64url = (bytes: Uint8Array) =>
	b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const textB64url = (t: string) => b64url(new TextEncoder().encode(t));

function derLaenge(n: number): number[] {
	if (n < 0x80) return [n];
	const bytes: number[] = [];
	for (let x = n; x > 0; x >>= 8) bytes.unshift(x & 0xff);
	return [0x80 | bytes.length, ...bytes];
}

/** GitHub liefert PKCS#1; WebCrypto braucht PKCS#8 – also in die PKCS#8-Hülle packen. */
export function pkcs8Aus(pem: string): Uint8Array<ArrayBuffer> {
	const pkcs1 = /BEGIN RSA PRIVATE KEY/.test(pem);
	const roh = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
	const der = Uint8Array.from(atob(roh), (c) => c.charCodeAt(0));
	if (!pkcs1) return der;
	const algo = [
		0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00
	];
	const oktett = [0x04, ...derLaenge(der.length), ...der];
	const inhalt = [0x02, 0x01, 0x00, ...algo, ...oktett];
	return Uint8Array.from([0x30, ...derLaenge(inhalt.length), ...inhalt]);
}

/** JWT der App (RS256, 9 Minuten gültig, 60 s Puffer für Uhrenabweichung). */
export async function appJwt(appId: string, pem: string, jetzt = Date.now()): Promise<string> {
	let key: CryptoKey;
	try {
		key = await crypto.subtle.importKey(
			'pkcs8',
			pkcs8Aus(pem),
			{ name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
			false,
			['sign']
		);
	} catch (e) {
		throw new Error(
			`Der private Schlüssel der GitHub-App ist ungültig oder unvollständig (${(e as Error).message}). Inhalt der .pem-Datei vollständig als Secret setzen.`,
			{ cause: e }
		);
	}
	const s = Math.floor(jetzt / 1000);
	const daten = `${textB64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${textB64url(JSON.stringify({ iat: s - 60, exp: s + 540, iss: appId }))}`;
	const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(daten));
	return `${daten}.${b64url(new Uint8Array(sig))}`;
}

let tokenCache: { schluessel: string; token: string; bis: number } | undefined;

/** Nur für Tests. */
export function leereTokenCache(): void {
	tokenCache = undefined;
}

const kopf = (token: string, accept = 'application/vnd.github+json') => ({
	Authorization: `Bearer ${token}`,
	Accept: accept,
	'X-GitHub-Api-Version': '2022-11-28',
	'User-Agent': 'ortskundig-worker'
});

/** Installations-Token, nur für dieses Repo und nur Lesen; bis 5 Minuten vor Ablauf wiederverwendet. */
async function installationsToken(
	k: GithubKonfig,
	holen: typeof fetch,
	jetzt: number
): Promise<string> {
	const cacheSchluessel = `${k.appId}|${k.repo}`;
	if (tokenCache?.schluessel === cacheSchluessel && tokenCache.bis > jetzt) return tokenCache.token;
	const jwt = await appJwt(k.appId, k.schluessel, jetzt);
	const inst = await holen(`${API}/repos/${k.repo}/installation`, { headers: kopf(jwt) });
	if (!inst.ok) {
		throw new Error(
			inst.status === 404
				? `GitHub-App ist für ${k.repo} nicht installiert (HTTP 404) – unter „Install App“ das Repo freigeben.`
				: `GitHub lehnt die App ab (HTTP ${inst.status}${await grund(inst)}) – App-ID und Schlüssel prüfen.`
		);
	}
	const { id } = (await inst.json()) as { id: number };
	const res = await holen(`${API}/app/installations/${id}/access_tokens`, {
		method: 'POST',
		headers: kopf(jwt),
		body: JSON.stringify({
			repositories: [k.repo.split('/')[1]],
			permissions: { contents: 'read' }
		})
	});
	if (!res.ok)
		throw new Error(`GitHub-Token nicht erhalten (HTTP ${res.status}${await grund(res)}).`);
	const { token, expires_at } = (await res.json()) as { token: string; expires_at: string };
	tokenCache = { schluessel: cacheSchluessel, token, bis: Date.parse(expires_at) - 5 * 60_000 };
	return token;
}

/** GitHubs eigene Fehlermeldung anhängen, z. B. „Bad credentials“. */
async function grund(res: Response): Promise<string> {
	try {
		const { message } = (await res.json()) as { message?: string };
		return message ? `: ${message}` : '';
	} catch {
		return '';
	}
}

const repoPfad = (p: string) => p.split('/').map(encodeURIComponent).join('/');

export function githubSpeicher(k: GithubKonfig, holen: typeof fetch = fetch): R2Speicher {
	const liste = k.repo.split('/')[1];
	const basis = k.verzeichnis.replace(/^\.?\/*|\/+$/g, '');
	const dataPfad = `${basis ? `${basis}/` : ''}data/`;

	/** Alle Jahresdateien aus dem Git-Baum: Schlüssel <liste>/<jahr>/<datei> → Pfad, Größe, sha. */
	async function dateien(): Promise<Map<string, { pfad: string; size: number; sha: string }>> {
		const token = await installationsToken(k, holen, Date.now());
		const res = await holen(
			`${API}/repos/${k.repo}/git/trees/${encodeURIComponent(k.ref)}?recursive=1`,
			{ headers: kopf(token) }
		);
		if (!res.ok) {
			throw new Error(
				`Repo-Inhalt nicht lesbar (HTTP ${res.status}${await grund(res)}) – hat die App „Contents: Read-only“ und gibt es den Branch ${k.ref}?`
			);
		}
		const { tree } = (await res.json()) as {
			tree: { path: string; type: string; size?: number; sha: string }[];
		};
		const karte = new Map<string, { pfad: string; size: number; sha: string }>();
		for (const e of tree) {
			if (e.type !== 'blob' || !e.path.startsWith(dataPfad)) continue;
			const m = /^(\d{4})\/(.+)$/.exec(e.path.slice(dataPfad.length));
			if (m && DATEI.test(m[2])) {
				karte.set(`${liste}/${m[1]}/${m[2]}`, { pfad: e.path, size: e.size ?? 0, sha: e.sha });
			}
		}
		// Feste Adresse für die neueste Excel-Liste, wie aktuell.xlsx im Bucket.
		const neueste = [...karte.entries()]
			.filter(([key]) => key.endsWith('.xlsx'))
			.sort(([a], [b]) => b.localeCompare(a))[0];
		if (neueste) karte.set(`${liste}/aktuell.xlsx`, neueste[1]);
		return karte;
	}

	return {
		async list({ prefix = '' }): Promise<R2Liste> {
			const objects = [...(await dateien()).entries()]
				.filter(([key]) => key.startsWith(prefix))
				.map(([key, d]) => ({ key, size: d.size }));
			return { objects, truncated: false };
		},
		async get(key): Promise<R2ObjektInhalt | null> {
			const datei = (await dateien()).get(key);
			if (!datei) return null;
			const token = await installationsToken(k, holen, Date.now());
			const res = await holen(
				`${API}/repos/${k.repo}/contents/${repoPfad(datei.pfad)}?ref=${encodeURIComponent(k.ref)}`,
				{ headers: kopf(token, 'application/vnd.github.raw+json') }
			);
			if (res.status === 404) return null;
			if (!res.ok || !res.body) throw new Error(`Datei nicht lesbar (HTTP ${res.status}).`);
			const endung = datei.pfad.split('.').at(-1) ?? '';
			return {
				body: res.body,
				size: datei.size,
				httpEtag: `"${datei.sha}"`,
				httpMetadata: { contentType: ENDUNGEN[endung] ?? 'application/octet-stream' }
			};
		}
	};
}
