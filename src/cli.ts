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
import { VERSION, setzeKontakt } from './agent.ts';
import {
	type BezirksKarte,
	type LinienLage,
	type OsmStrassen,
	bezirkeDerKarte,
	blattName,
	leseBezirksKarte,
	linienLage,
	nachLaufweg,
	ordneBezirke,
	unbekannteStrassen
} from './bezirke.ts';
import { type Rueckblick, rueckblick } from './ruecklauf.ts';
import {
	type Lauf,
	karte,
	leseCsv,
	schreibeCsv,
	schreibeXlsx,
	vergleiche,
	vorjahr
} from './ausgabe.ts';
import { SERIENBRIEF_FELDER, serienbrief } from './serienbrief.ts';
import { normalisiereTelefon } from './telefon.ts';
import { ladeConfig } from './config.ts';
import { elementeZuFirmen, ergaenzePositionen, mischeErgaenzungen, sortiere } from './firmen.ts';
import { fehlerText, type Geometrie, osmAusGeofabrik } from './geofabrik.ts';
import { anredeName, liesAlle, wendeImpressumAn } from './impressum.ts';
import { berichtLuecken, findeLuecken, type Gewerbegebaeude } from './luecken.ts';
import { baueQuery, bestimmeGebiet, overpass } from './overpass.ts';
import {
	berichtVorschlaege,
	findeVorschlaege,
	ladeOverture,
	type OvertureOrt,
	positionenAusOverture,
	pruefeVorschlaege,
	sortiereVorschlaege,
	VORSCHLAG_FELDER
} from './overture.ts';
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
): Promise<{
	elements: OsmElement[];
	beschreibung: string;
	/** nur mit Geofabrik: benannte Straßen für die Prüfung der Bezirkskarte */
	strassen?: { linien: OsmStrassen; namen: string[] };
	/** nur mit Geofabrik: unbenannte Gewerbegebäude für den Hinweis auf Lücken */
	gewerbegebaeude?: Gewerbegebaeude[];
	/** nur mit Geofabrik: Grenze des Gebiets für Overture Maps */
	gebiet?: Geometrie;
}> {
	if (quelle === 'overpass' || (!cfg.geofabrik && quelle !== 'geofabrik'))
		return ausOverpass(cfg, verzeichnis);
	if (!cfg.geofabrik) throw new Error('--quelle geofabrik braucht „geofabrik“ in der Config.');
	const arbeitsordner = mkdtempSync(path.join(tmpdir(), 'ortskundig-'));
	try {
		return await osmAusGeofabrik(cfg, verzeichnis, arbeitsordner);
	} catch (e) {
		if (quelle === 'geofabrik') throw e;
		console.error(`Geofabrik fehlgeschlagen: ${fehlerText(e)}
→ Versuche Overpass.`);
		return ausOverpass(cfg, verzeichnis);
	} finally {
		rmSync(arbeitsordner, { recursive: true, force: true });
	}
}

/** Budget für alle Website-Abfragen eines Laufs: erst Impressen, der Rest für Vorschläge. */
const WEBSITES_MS = 12 * 60_000;

/** Orte aus Overture Maps; scheitert das, entsteht die Liste trotzdem und der Bericht sagt es. */
async function overtureOrte(gebiet: Geometrie): Promise<{ orte: OvertureOrt[]; fehler?: string }> {
	const arbeitsordner = mkdtempSync(path.join(tmpdir(), 'ortskundig-'));
	try {
		return { orte: await ladeOverture(gebiet, arbeitsordner) };
	} catch (e) {
		console.error(`Overture Maps fehlgeschlagen: ${fehlerText(e)}`);
		return { orte: [], fehler: fehlerText(e) };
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
	const ergaenzungen = leseCsv(path.join(verzeichnis, 'ergaenzungen.csv'));
	const gemischt = mischeErgaenzungen(osm.firmen, ergaenzungen, cfg.ort, jahr);
	let firmen = gemischt.firmen;
	if (!firmen.length) throw new Error('Keine Firmen gefunden – Gebiet prüfen.');
	const mitWebsites = cfg.impressum && !values['ohne-impressum'] && !values['input-json'];
	const websitesEnde = Date.now() + WEBSITES_MS;
	if (mitWebsites) await mitImpressum(firmen);
	for (const f of firmen) f.kontakt_quelle ||= f.email || f.telefon ? 'OSM' : '';
	for (const f of firmen) {
		f.anrede_name ||= anredeName(f.kontaktperson);
		f.telefon = normalisiereTelefon(f.telefon);
	}
	ergaenzePositionen(firmen, osmDaten.elements);
	const overture =
		cfg.overture && osmDaten.gebiet ? await overtureOrte(osmDaten.gebiet) : undefined;
	if (overture) positionenAusOverture(firmen, overture.orte, cfg.ort);
	firmen = sortiere(firmen);
	let bezirksKarte: BezirksKarte | undefined;
	if (cfg.bezirke_karte) {
		const datei = path.join(verzeichnis, cfg.bezirke_karte);
		try {
			bezirksKarte = leseBezirksKarte(JSON.parse(readFileSync(datei, 'utf8')));
		} catch (e) {
			throw new Error(`${cfg.bezirke_karte}: ${(e as Error).message}`, { cause: e });
		}
	}
	const ohneBezirkStrassen = cfg.firmen_nach_bezirk
		? ordneBezirke(firmen, cfg.bezirke, bezirksKarte, cfg.bezirke_abstand)
		: [];
	const pruefung: BezirksPruefung = {
		lage:
			bezirksKarte && osmDaten.strassen
				? linienLage(bezirksKarte, cfg.bezirke, osmDaten.strassen.linien)
				: undefined,
		unbekannt: osmDaten.strassen ? unbekannteStrassen(cfg.bezirke, osmDaten.strassen.namen) : []
	};
	const luecken =
		osmDaten.gewerbegebaeude && osmDaten.strassen
			? findeLuecken(osmDaten.gewerbegebaeude, osmDaten.elements, firmen, osmDaten.strassen)
			: [];
	const vorschlaege = overture
		? findeVorschlaege(overture.orte, firmen, osmDaten.elements, ergaenzungen, cfg)
		: [];
	if (vorschlaege.length && mitWebsites) {
		console.log(`Prüfe ${vorschlaege.filter((v) => v.website).length} Vorschläge …`);
		await pruefeVorschlaege(
			vorschlaege,
			luecken.map((l) => l.strasse),
			websitesEnde
		);
	}
	const bezirksNamen = cfg.firmen_nach_bezirk
		? [
				...Object.keys(cfg.bezirke),
				...(bezirksKarte ? bezirkeDerKarte(bezirksKarte).filter((b) => !(b in cfg.bezirke)) : [])
			]
		: [];
	const mitBezirken = bezirksNamen.length > 0;

	const vj = vorjahr(data, jahr);
	const { neu, weg } = vergleiche(firmen, vj.firmen, vj.jahr !== undefined);

	const ziel = path.join(data, String(jahr));
	mkdirSync(ziel, { recursive: true });
	schreibeCsv(path.join(ziel, 'firmen.csv'), firmen);
	schreibeCsv(path.join(ziel, 'neu.csv'), neu);
	schreibeCsv(path.join(ziel, 'weggefallen.csv'), weg);
	schreibeCsv(path.join(ziel, 'serienbrief.csv'), serienbrief(firmen, jahr), SERIENBRIEF_FELDER);
	if (overture && !overture.fehler)
		schreibeCsv(
			path.join(ziel, 'vorschlaege.csv'),
			sortiereVorschlaege(vorschlaege),
			VORSCHLAG_FELDER
		);
	writeFileSync(path.join(ziel, 'karte.geojson'), JSON.stringify(karte(firmen)));
	// Bezirke mit ablegen, damit die Karte im Worker sie zeigen kann (nur Geometrie und Namen).
	if (bezirksKarte && cfg.bezirke_karte) {
		writeFileSync(
			path.join(ziel, 'bezirke.geojson'),
			JSON.stringify(JSON.parse(readFileSync(path.join(verzeichnis, cfg.bezirke_karte), 'utf8')))
		);
	}
	const blaetter: Record<string, Firma[]> = { Alle: firmen, Neu: neu, Weggefallen: weg };
	if (mitBezirken) {
		const vergeben = new Set(Object.keys(blaetter).map((k) => k.toLowerCase()));
		for (const b of bezirksNamen) {
			blaetter[blattName(b, vergeben)] = nachLaufweg(firmen.filter((f) => f.bezirk === b));
		}
		const ohne = firmen.filter((f) => !f.bezirk);
		if (ohne.length) blaetter[blattName('Ohne Bezirk', vergeben)] = nachLaufweg(ohne);
	}
	await schreibeXlsx(path.join(ziel, `${cfg.titel} ${jahr}.xlsx`), blaetter);

	const anzahl = (pred: (f: Firma) => boolean) => firmen.filter(pred).length;
	const zeile = (f: Firma) => `- ${f.name} – ${f.strasse ?? ''} ${f.hausnummer ?? ''}`.trimEnd();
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
		...berichtBezirke(firmen, bezirksNamen, ohneBezirkStrassen, pruefung, cfg.bezirke_karte),
		...berichtLuecken(luecken),
		...(overture?.fehler
			? [
					'',
					'### ⚠️ Keine Vorschläge aus Overture Maps',
					'',
					`Die Abfrage ist gescheitert, die Liste selbst ist vollständig: ${overture.fehler}`
				]
			: overture
				? berichtVorschlaege(vorschlaege)
				: []),
		...berichtRuecklauf(
			rueckblick(ergaenzungen),
			data,
			anzahl((f) => f.prioritaet === 'A' && !!f.gespendet_zuletzt)
		),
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

	const lauf: Lauf = {
		titel: cfg.titel,
		jahr,
		erstellt: new Date().toISOString(),
		firmen: firmen.length,
		neu: neu.length,
		weggefallen: weg.length,
		mit_email: anzahl((f) => !!f.email),
		mit_kontaktperson: anzahl((f) => !!f.kontaktperson),
		prioritaet_a: anzahl((f) => f.prioritaet.toUpperCase() === 'A'),
		bezirke: Object.fromEntries(bezirksNamen.map((b) => [b, anzahl((f) => f.bezirk === b)])),
		ortskundig: VERSION
	};
	writeFileSync(path.join(ziel, 'lauf.json'), `${JSON.stringify(lauf, null, '\t')}\n`);

	console.log(bericht);
	if (process.env.GITHUB_STEP_SUMMARY)
		appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${bericht}\n`);
	writeFileSync(path.join(ziel, 'bericht.md'), `${bericht}\n`);
}

interface BezirksPruefung {
	lage?: LinienLage;
	unbekannt: { strasse: string; vorschlag?: string }[];
}

/** Ab diesem Median-Abstand (m) liegen die Bezirkslinien wohl verschoben oder falsch skaliert. */
const LINIEN_WARNUNG = 15;

function berichtBezirke(
	firmen: Firma[],
	namen: string[],
	offen: string[],
	pruefung: BezirksPruefung,
	kartenDatei = 'bezirke.geojson'
): string[] {
	const meter = (m: number) => `${Math.round(m)} m`;
	const lage = pruefung.lage;
	const daneben = lage ? lage.bezirke.filter((b) => b.median > LINIEN_WARNUNG) : [];
	const warnungLage =
		lage && (lage.median > LINIEN_WARNUNG || daneben.length)
			? [
					'',
					'#### ⚠️ Bezirkslinien liegen neben den Straßen',
					'',
					`Die Linien in \`${kartenDatei}\` liegen im Median ${meter(lage.median)} neben den OSM-Straßen ihrer Bezirke (am weitesten: ${daneben
						.slice(0, 8)
						.map((b) => `${b.bezirk} ${meter(b.median)}`)
						.join(
							', '
						)}). Meist ist die Karte beim Übertragen verschoben oder falsch skaliert worden.${namen.length ? ' Dann ordnet `bezirke_abstand` Firmen an geteilten Straßen womöglich falsch zu.' : ''} Bitte die Linien neu an den Straßen ausrichten.`
				]
			: [];
	// Bezirke nur auf der Karte (firmen_nach_bezirk: false): keine Zahlen, nur die Lage der Linien.
	if (!namen.length) return warnungLage;
	const warnungNamen = pruefung.unbekannt.length
		? [
				'',
				'#### Straßennamen prüfen',
				'',
				'Diese Straßen aus `bezirke` gibt es in OSM im Gebiet nicht. Firmen mit dieser Adresse werden trotzdem zugeordnet, solange ihre Adresse genauso geschrieben ist – oft ist es aber ein Tippfehler oder eine Abkürzung:',
				'',
				...pruefung.unbekannt.map(
					(u) => `- ${u.strasse}${u.vorschlag ? ` – gemeint ist wohl „${u.vorschlag}“` : ''}`
				)
			]
		: [];
	const zahl = (b: string) => firmen.filter((f) => f.bezirk === b).length;
	return [
		'',
		'### Sammelbezirke',
		'',
		...namen.map((b) => `- ${b}: ${zahl(b)}`),
		`- Ohne Bezirk: ${firmen.filter((f) => !f.bezirk).length}`,
		...(offen.length
			? [
					'',
					`Diese Straßen gehören zu keinem Bezirk (in \`ortskundig.json\` unter \`bezirke\` ergänzen): ${offen.slice(0, 60).join(', ')}${offen.length > 60 ? ' …' : ''}`
				]
			: []),
		...warnungLage,
		...warnungNamen
	];
}

const euro = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

function berichtRuecklauf(jahre: Rueckblick[], data: string, treue: number): string[] {
	if (!jahre.length) return [];
	return [
		'',
		'### Rücklauf',
		'',
		...jahre.slice(0, 5).map((r) => {
			const liste = leseCsv(path.join(data, String(r.jahr), 'firmen.csv')).length;
			const quote = liste
				? ` von ${liste} Firmen (${Math.round((r.spender / liste) * 100)} %)`
				: '';
			const summe = r.mitBetrag
				? `, Summe ${euro.format(r.summe)} (${r.mitBetrag} mit Betrag)`
				: '';
			return `- ${r.jahr}: ${r.spender} Spender${quote}${summe}`;
		}),
		`- Priorität A wegen Spende in den letzten zwei Jahren: ${treue}`
	];
}

main().catch((e: unknown) => {
	console.error((e as Error).message);
	process.exit(1);
});
