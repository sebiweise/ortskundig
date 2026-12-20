import { generateKeyPairSync, createVerify } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appJwt, githubSpeicher, leereTokenCache, pkcs8Aus } from '../worker/github.ts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pkcs1 = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const dekodiere = (t: string) =>
	JSON.parse(Buffer.from(t, 'base64url').toString()) as Record<string, unknown>;

describe('GitHub-App', () => {
	it('verpackt PKCS#1 so, dass es dem PKCS#8-Export entspricht', () => {
		const roh = Buffer.from(pkcs8.replace(/-----[^-]+-----|\s/g, ''), 'base64');
		expect(Buffer.from(pkcs8Aus(pkcs1)).equals(roh)).toBe(true);
		expect(Buffer.from(pkcs8Aus(pkcs8)).equals(roh)).toBe(true);
	});

	it('signiert das App-JWT mit RS256', async () => {
		const jetzt = Date.UTC(2026, 11, 20, 12);
		const jwt = await appJwt('12345', pkcs1, jetzt);
		const [k, i, sig] = jwt.split('.');
		expect(dekodiere(k)).toEqual({ alg: 'RS256', typ: 'JWT' });
		expect(dekodiere(i)).toEqual({ iat: jetzt / 1000 - 60, exp: jetzt / 1000 + 540, iss: '12345' });
		const pruefer = createVerify('RSA-SHA256');
		pruefer.update(`${k}.${i}`);
		expect(pruefer.verify(publicKey, Buffer.from(sig, 'base64url'))).toBe(true);
	});
});

describe('Quelle GitHub', () => {
	const baum = [
		{ path: 'data', type: 'tree', sha: 't' },
		{ path: 'data/2025/Firmenliste 2025.xlsx', type: 'blob', size: 100, sha: 'a1' },
		{ path: 'data/2026/Firmenliste 2026.xlsx', type: 'blob', size: 200, sha: 'b1' },
		{ path: 'data/2026/lauf.json', type: 'blob', size: 50, sha: 'b2' },
		{ path: 'data/2026/notizen.txt', type: 'blob', size: 5, sha: 'b3' },
		{ path: 'data/README.md', type: 'blob', size: 5, sha: 'r' },
		{ path: 'ergaenzungen.csv', type: 'blob', size: 10, sha: 'e' },
		{ path: 'ortskundig.json', type: 'blob', size: 10, sha: 'o' }
	];
	const holen = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
		const u = String(url);
		const auth = new Headers(init?.headers).get('Authorization') ?? '';
		if (u.endsWith('/repos/verein/haussammlung-firmen/installation')) {
			expect(auth).toMatch(/^Bearer ey/);
			return Response.json({ id: 77 });
		}
		if (u.endsWith('/app/installations/77/access_tokens')) {
			expect(JSON.parse(String(init?.body))).toEqual({
				repositories: ['haussammlung-firmen'],
				permissions: { contents: 'read' }
			});
			return Response.json({
				token: 'ghs_x',
				expires_at: new Date(Date.now() + 3600_000).toISOString()
			});
		}
		expect(auth).toBe('Bearer ghs_x');
		if (u.includes('/git/trees/main?recursive=1')) return Response.json({ tree: baum });
		if (u.includes('/contents/data/2026/Firmenliste%202026.xlsx?ref=main'))
			return new Response('xlsx-2026');
		return new Response('nicht da', { status: 404 });
	});
	const quelle = githubSpeicher(
		{
			appId: '1',
			schluessel: pkcs1,
			repo: 'verein/haussammlung-firmen',
			ref: 'main',
			verzeichnis: '.'
		},
		holen as unknown as typeof fetch
	);

	beforeEach(() => {
		leereTokenCache();
		holen.mockClear();
	});

	it('listet nur Jahresdateien mit bekannten Endungen, plus aktuell.xlsx', async () => {
		const { objects } = await quelle.list({});
		expect(objects.map((o) => o.key).sort()).toEqual([
			'haussammlung-firmen/2025/Firmenliste 2025.xlsx',
			'haussammlung-firmen/2026/Firmenliste 2026.xlsx',
			'haussammlung-firmen/2026/lauf.json',
			'haussammlung-firmen/aktuell.xlsx'
		]);
	});

	it('liefert Dateien aus, aktuell.xlsx ist die neueste Liste', async () => {
		const datei = await quelle.get('haussammlung-firmen/aktuell.xlsx');
		expect(await new Response(datei?.body).text()).toBe('xlsx-2026');
		expect(datei?.httpMetadata?.contentType).toContain('spreadsheetml');
		// Token wird wiederverwendet: einmal Installation + Token, danach nur noch Inhalte.
		await quelle.get('haussammlung-firmen/2026/Firmenliste 2026.xlsx');
		expect(holen.mock.calls.filter(([u]) => String(u).includes('access_tokens'))).toHaveLength(1);
	});

	it('liefert nichts außerhalb von data/<jahr>/', async () => {
		for (const key of [
			'haussammlung-firmen/../ergaenzungen.csv',
			'ergaenzungen.csv',
			'haussammlung-firmen/2026/notizen.txt',
			'haussammlung-firmen/README.md',
			'andere-liste/2026/Firmenliste 2026.xlsx'
		]) {
			expect(await quelle.get(key)).toBeNull();
		}
		expect(holen.mock.calls.some(([u]) => String(u).includes('/contents/'))).toBe(false);
	});

	it('meldet eine fehlende Installation verständlich', async () => {
		const ohne = githubSpeicher(
			{ appId: '1', schluessel: pkcs1, repo: 'verein/fremd', ref: 'main', verzeichnis: '.' },
			(async () => new Response('', { status: 404 })) as unknown as typeof fetch
		);
		await expect(ohne.list({})).rejects.toThrow(/nicht installiert/);
	});
});
