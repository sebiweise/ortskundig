/**
 * ortskundig – Firmenliste eines Ortes aus OpenStreetMap, z. B. für Spendenaufrufe.
 *
 *   node src/cli.ts                               Daten im aktuellen Ordner, aktuelles Jahr
 *   node src/cli.ts --verzeichnis ../verein       Ordner mit ortskundig.json, ergaenzungen.csv, data/
 *   node src/cli.ts --jahr 2027                   Jahr erzwingen
 *   node src/cli.ts --quelle overpass             Overpass statt Geofabrik
 *   node src/cli.ts --ohne-impressum              Websites nicht abrufen
 *   node src/cli.ts --input-json a.json           Overpass-Antwort aus Datei (offline testen)
 */
import {
	appendFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { setzeKontakt } from './agent.ts';
import { leseCsv, schreibeCsv, schreibeXlsx, vergleiche, vorjahr } from './ausgabe.ts';
import { ladeConfig } from './config.ts';
import { elementeZuFirmen, mischeErgaenzungen, sortiere } from './firmen.ts';
import { osmAusGeofabrik } from './geofabrik.ts';
import { anredeName, liesAlle, wendeImpressumAn } from './impressum.ts';
import { baueQuery, bestimmeGebiet, overpass } from './overpass.ts';
import type { Config, Firma, OsmElement } from './typen.ts';

async function mitImpressum(firmen: Firma[]): Promise<void> {
	const websites = firmen.map((f) => f.website).filter(Boolean);
	console.log(`Lese Impressum von ${new Set(websites).size} Websites …`);
	wendeImpressumAn(firmen, await liesAlle(websites));
}

async function ausOverpass(cfg: Config, verzeichnis: string) {
	const gebiet = await bestimmeGebiet(cfg, verzeichnis);
	console.log(`Gebiet: ${gebiet.beschreibung} (Overpass)`);
	const antwort = await overpass(baueQuery(cfg, gebiet));
	return { elements: antwort.elements, beschreibung: `${gebiet.beschreibung} (Overpass)` };
}

/** Geofabrik, wenn konfiguriert; scheitert das, Overpass als Rückfallebene. */
async function ladeOsm(
	cfg: Config,
	verzeichnis: string,
	quelle: string | undefined
): Promise<{ elements: OsmElement[]; beschreibung: string }> {
	if (quelle === 'overpass' || (!cfg.geofabrik && quelle !== 'geofabrik'))
		return ausOverpass(cfg, verzeichnis);
	if (!cfg.geofabrik) throw new Error('--quelle geofabrik braucht „geofabrik“ in der Config.');
	const arbeitsordner = mkdtempSync(path.join(tmpdir(), 'ortskundig-'));
	try {
		return await osmAusGeofabrik(cfg, verzeichnis, arbeitsordner);
	} catch (e) {
		if (quelle === 'geofabrik') throw e;
		console.error(`Geofabrik fehlgeschlagen: ${(e as Error).message}
→ Versuche Overpass.`);
		return ausOverpass(cfg, verzeichnis);
	} finally {
		rmSync(arbeitsordner, { recursive: true, force: true });
	}
}

async function main(): Promise<void> {
	const { values } = parseArgs({
		options: {
			verzeichnis: { type: 'string', default: '.' },
			config: { type: 'string', default: 'ortskundig.json' },
			jahr: { type: 'string', default: String(new Date().getFullYear()) },
			quelle: { type: 'string' },
			'input-json': { type: 'string' },
			'ohne-impressum': { type: 'boolean', default: false }
		}
	});
	if (values.quelle && !['geofabrik', 'overpass'].includes(values.quelle)) {
		throw new Error('--quelle muss geofabrik oder overpass sein.');
	}
	const verzeichnis = path.resolve(values.verzeichnis);
	const data = path.join(verzeichnis, 'data');
	const jahr = Number(values.jahr);
	if (!/^\d{4}$/.test(values.jahr)) throw new Error(`Ungültiges Jahr: ${values.jahr}`);
	const cfg = ladeConfig(path.resolve(verzeichnis, values.config));
	setzeKontakt(cfg.kontakt);

	const osmDaten = values['input-json']
		? {
				elements: (
					JSON.parse(readFileSync(values['input-json'], 'utf8')) as { elements: OsmElement[] }
				).elements,
				beschreibung: 'Testdaten'
			}
		: await ladeOsm(cfg, verzeichnis, values.quelle);
	const gebietText = osmDaten.beschreibung;
	console.log(`${osmDaten.elements.length} OSM-Objekte im Gebiet`);

	const osm = elementeZuFirmen(osmDaten.elements, cfg);
	const gemischt = mischeErgaenzungen(
		osm.firmen,
		leseCsv(path.join(verzeichnis, 'ergaenzungen.csv')),
		cfg.ort
	);
	let firmen = gemischt.firmen;
	if (!firmen.length) throw new Error('Keine Firmen gefunden – Gebiet prüfen.');
	if (cfg.impressum && !values['ohne-impressum'] && !values['input-json'])
		await mitImpressum(firmen);
	for (const f of firmen) f.kontakt_quelle ||= f.email || f.telefon ? 'OSM' : '';
	for (const f of firmen) f.anrede_name ||= anredeName(f.kontaktperson);
	firmen = sortiere(firmen);

	const vj = vorjahr(data, jahr);
	const { neu, weg } = vergleiche(firmen, vj.firmen, vj.jahr !== undefined);

	const ziel = path.join(data, String(jahr));
	mkdirSync(ziel, { recursive: true });
	schreibeCsv(path.join(ziel, 'firmen.csv'), firmen);
	schreibeCsv(path.join(ziel, 'neu.csv'), neu);
	schreibeCsv(path.join(ziel, 'weggefallen.csv'), weg);
	await schreibeXlsx(path.join(ziel, `${cfg.titel} ${jahr}.xlsx`), {
		Alle: firmen,
		Neu: neu,
		Weggefallen: weg
	});

	const anzahl = (pred: (f: Firma) => boolean) => firmen.filter(pred).length;
	const zeile = (f: Firma) => `- ${f.name} – ${f.strasse} ${f.hausnummer}`.trimEnd();
	const bericht = [
		`## ${cfg.titel} ${jahr}`,
		'',
		`- Gebiet: ${gebietText}`,
		`- Firmen gesamt: **${firmen.length}** (davon ${anzahl((f) => !f.strasse)} ohne Straße, ${anzahl((f) => !!f.kette)} Ketten-Filialen)`,
		`- Mit E-Mail: ${anzahl((f) => !!f.email)}, mit Kontaktperson: ${anzahl((f) => !!f.kontaktperson)}, Impressum gefunden: ${anzahl((f) => f.impressum_status === 'ok')}`,
		`- Vergleich mit: ${vj.jahr ?? '– (erster Lauf)'}`,
		`- Neu: **${neu.length}**, weggefallen: **${weg.length}**`,
		`- Bereinigt: ${osm.statistik.dublettenZusammengefuehrt} Dubletten zusammengeführt, ${osm.statistik.adressenErgaenzt} Adressen und ${osm.statistik.plzErgaenzt} PLZ ergänzt`,
		'',
		`Dateien: \`data/${jahr}/\``,
		...(neu.length ? ['', '### Neu', ...neu.slice(0, 50).map(zeile)] : []),
		...(weg.length ? ['', '### Weggefallen', ...weg.slice(0, 50).map(zeile)] : []),
		...(gemischt.verwaist.length
			? [
					'',
					'### ⚠️ Ergänzungen ohne Treffer',
					'',
					'Diese Zeilen aus `ergaenzungen.csv` passen zu keiner Firma mehr (osm_id in OSM geändert oder Firma weg). Bitte osm_id aktualisieren, sonst gehen Priorität und Notizen verloren.',
					'',
					...gemischt.verwaist.map((v) => `- \`${v.osm_id}\` ${v.name} – ${v.grund}`)
				]
			: [])
	].join('\n');

	console.log(bericht);
	if (process.env.GITHUB_STEP_SUMMARY)
		appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${bericht}\n`);
	writeFileSync(path.join(ziel, 'bericht.md'), `${bericht}\n`);
}

main().catch((e: unknown) => {
	console.error((e as Error).message);
	process.exit(1);
});
