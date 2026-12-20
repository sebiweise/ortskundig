/**
 * Lokale Vorschau für `pnpm app:dev`: beantwortet /_/api/… und Datei-Abrufe mit derselben Logik
 * wie der Worker (daten()), aber mit Dateien von der Platte und ohne Login.
 *
 * Quelle: ein Ordner mit data/<jahr>/… – wie das Repo des Vereins. Standard sind die erfundenen
 * Beispieldaten in worker/app/beispiel; ein echtes Repo mit ORTSKUNDIG_DATEN=<pfad>.
 * Nur für die Entwicklung: Der Dev-Server lauscht ausschließlich auf localhost.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

import { daten, type R2Speicher } from '../index.ts';

const TYPEN: Record<string, string> = {
	xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	csv: 'text/csv; charset=utf-8',
	md: 'text/markdown; charset=utf-8',
	geojson: 'application/geo+json',
	json: 'application/json'
};

function ordnerSpeicher(wurzel: string): R2Speicher {
	const liste = basename(resolve(wurzel));
	const dataOrdner = join(wurzel, 'data');
	const dateien = () => {
		const karte = new Map<string, string>();
		for (const jahr of readdirSync(dataOrdner)) {
			if (!/^\d{4}$/.test(jahr)) continue;
			for (const name of readdirSync(join(dataOrdner, jahr))) {
				if (/\.(xlsx|csv|md|geojson|json)$/.test(name)) {
					karte.set(`${liste}/${jahr}/${name}`, join(dataOrdner, jahr, name));
				}
			}
		}
		return karte;
	};
	return {
		async list({ prefix = '' }) {
			const objects = [...dateien()]
				.filter(([key]) => key.startsWith(prefix))
				.map(([key, pfad]) => ({ key, size: statSync(pfad).size, uploaded: statSync(pfad).mtime }));
			return { objects, truncated: false };
		},
		async get(key) {
			const pfad = dateien().get(key);
			if (!pfad) return null;
			const inhalt = readFileSync(pfad);
			return {
				body: new Response(inhalt).body as ReadableStream,
				size: inhalt.length,
				httpEtag: '"vorschau"',
				httpMetadata: { contentType: TYPEN[pfad.split('.').at(-1) ?? ''] }
			};
		}
	};
}

export function vorschau(): Plugin {
	return {
		name: 'ortskundig-vorschau',
		apply: 'serve',
		configureServer(server) {
			const wurzel =
				process.env.ORTSKUNDIG_DATEN ?? fileURLToPath(new URL('./beispiel', import.meta.url));
			const quelle = ordnerSpeicher(wurzel);
			server.config.logger.info(`  Vorschau-Daten: ${resolve(wurzel)}`);
			server.middlewares.use(async (req, res, weiter) => {
				const url = new URL(req.url ?? '/', 'http://localhost');
				const pfad = decodeURIComponent(url.pathname).replace(/^\/+/, '');
				const seite = pfad === '' || /^_\/(jahr|karte)\//.test(pfad);
				// Seiten und App-Dateien liefert Vite; alles andere wie der Worker.
				if (seite || pfad.startsWith('_/app/')) {
					if (seite) req.url = '/_/app/';
					return weiter();
				}
				const antwort = await daten(quelle, pfad, url, 'vorschau@localhost');
				res.statusCode = antwort.status;
				antwort.headers.forEach((wert, name) => res.setHeader(name, wert));
				res.end(Buffer.from(await antwort.arrayBuffer()));
			});
		}
	};
}
