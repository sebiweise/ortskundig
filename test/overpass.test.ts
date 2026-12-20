import { afterEach, describe, expect, it, vi } from 'vitest';
import { overpass } from '../src/overpass.ts';

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function stubFetch(...antworten: (Response | Error)[]) {
	const fetchMock = vi.fn(async () => {
		const a = antworten.shift();
		if (!a) throw new Error('keine Antwort mehr');
		if (a instanceof Error) throw a;
		return a;
	});
	vi.stubGlobal('fetch', fetchMock);
	vi.spyOn(console, 'error').mockImplementation(() => undefined);
	return fetchMock;
}

describe('overpass', () => {
	it('liefert die Elemente der ersten gültigen Antwort', async () => {
		stubFetch(json({ elements: [{ type: 'node', id: 1 }] }));
		expect((await overpass('q', { pauseMs: 0 })).elements).toHaveLength(1);
	});

	it('nimmt unvollständige Antworten (remark) nicht hin und fragt den nächsten Server', async () => {
		const fetchMock = stubFetch(
			json({
				elements: [{ type: 'node', id: 1 }],
				remark: 'runtime error: Query timed out in "query" at line 3 after 241 seconds.'
			}),
			json({
				elements: [
					{ type: 'node', id: 1 },
					{ type: 'node', id: 2 }
				]
			})
		);
		expect((await overpass('q', { pauseMs: 0 })).elements).toHaveLength(2);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('wechselt bei Netzfehler und 5xx den Server', async () => {
		const fetchMock = stubFetch(new Error('ECONNRESET'), json({}, 504), json({ elements: [] }));
		expect((await overpass('q', { pauseMs: 0 })).elements).toEqual([]);
		expect(fetchMock).toHaveBeenCalledTimes(3);
	});

	it('bricht bei einer fehlerhaften Abfrage (400) sofort ab', async () => {
		const fetchMock = stubFetch(new Response('<p>Error: line 1: parse error</p>', { status: 400 }));
		await expect(overpass('q', { pauseMs: 0 })).rejects.toThrow(/HTTP 400.*parse error/);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('gibt nach drei Runden über alle Server auf', async () => {
		const fetchMock = stubFetch(...Array.from({ length: 9 }, () => json({}, 429)));
		await expect(overpass('q', { pauseMs: 0 })).rejects.toThrow(/nicht erreichbar.*429/);
		expect(fetchMock).toHaveBeenCalledTimes(9);
	});
});
