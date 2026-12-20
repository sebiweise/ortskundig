import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify/sync';
import writeExcelFile from 'write-excel-file/node';
import { vergleichsSchluessel } from './firmen.ts';
import { type Feld, type Firma, FELDER } from './typen.ts';

/**
 * Excel liest Zellen, die mit = + - @ (oder Tab/CR) beginnen, in einer CSV als Formel:
 * "+49 2173 …" wird zum Fehlerwert, fremde Websites könnten Formeln einschleusen.
 * Ein vorangestelltes Hochkomma macht daraus Text; beim Einlesen wird es wieder entfernt.
 */
const FORMEL_START = /^[=+\-@\t\r]/;
export const csvSchutz = (v: string) => (FORMEL_START.test(v) ? `'${v}` : v);
export const csvSchutzWeg = (v: string) => (/^'[=+\-@\t\r]/.test(v) ? v.slice(1) : v);

/** CSV mit Semikolon und BOM, damit Excel Umlaute und Spalten direkt erkennt. */
export function leseCsv(datei: string): Record<string, string>[] {
	if (!existsSync(datei)) return [];
	const zeilen = parse(readFileSync(datei, 'utf8'), {
		columns: true,
		delimiter: ';',
		bom: true,
		skip_empty_lines: true,
		relax_column_count: true
	}) as Record<string, string>[];
	return zeilen.map((z) =>
		Object.fromEntries(Object.entries(z).map(([k, v]) => [k, csvSchutzWeg(v ?? '')]))
	);
}

export function schreibeCsv<K extends string>(
	datei: string,
	zeilen: Record<K, string>[],
	spalten: readonly K[] = FELDER as unknown as readonly K[]
): void {
	const csv = stringify(
		zeilen.map((z) => spalten.map((k) => csvSchutz(z[k] ?? ''))),
		{ header: true, columns: [...spalten], delimiter: ';' }
	);
	writeFileSync(datei, `\uFEFF${csv}`, 'utf8');
}

/**
 * Punkte für die Karte im Worker. Bewusst ohne Kontaktpersonen, E-Mail und Telefon:
 * Die Karte zeigt nur, wo welche Firma ist.
 */
export function karte(firmen: Firma[]): object {
	return {
		type: 'FeatureCollection',
		features: firmen
			.filter((f) => f.lat && f.lon)
			.map((f) => ({
				type: 'Feature',
				geometry: { type: 'Point', coordinates: [Number(f.lon), Number(f.lat)] },
				properties: {
					name: f.name,
					adresse: `${f.strasse} ${f.hausnummer}`.trim(),
					kategorie: f.kategorie,
					prioritaet: f.prioritaet,
					bezirk: f.bezirk,
					gespendet_zuletzt: f.gespendet_zuletzt
				}
			}))
	};
}

/** Kennzahlen eines Laufs für die Startseite des Workers (lauf.json). */
export interface Lauf {
	titel: string;
	jahr: number;
	erstellt: string;
	firmen: number;
	neu: number;
	weggefallen: number;
	mit_email: number;
	mit_kontaktperson: number;
	prioritaet_a: number;
	bezirke: Record<string, number>;
	ortskundig: string;
}

const BREITEN: Partial<Record<Feld, number>> = {
	prioritaet: 9,
	name: 38,
	kette: 16,
	kategorie: 22,
	strasse: 26,
	kontaktperson: 28,
	anrede_name: 22,
	email: 28,
	website: 32,
	impressum_url: 30,
	impressum_status: 18,
	notiz: 30,
	quelle: 22,
	osm_link: 40
};

export async function schreibeXlsx(
	datei: string,
	blaetter: Record<string, Firma[]>
): Promise<void> {
	const columns = FELDER.map((k) => ({ width: BREITEN[k] ?? 14 }));
	await writeExcelFile(
		Object.entries(blaetter).map(([sheet, firmen]) => ({
			sheet,
			data: [
				FELDER.map((k) => ({ value: k, fontWeight: 'bold' as const })),
				...firmen.map((f) => FELDER.map((k) => ({ value: f[k] ?? '', type: String })))
			],
			columns,
			stickyRowsCount: 1,
			autoFilter: {
				from: { row: 1, column: 1 },
				to: { row: firmen.length + 1, column: FELDER.length }
			}
		}))
	).toFile(datei);
}

/** Letzte Jahresliste vor `jahr` aus data/<jahr>/firmen.csv. */
export function vorjahr(
	dataDir: string,
	jahr: number
): { jahr?: number; firmen: Record<string, string>[] } {
	const jahre = existsSync(dataDir)
		? readdirSync(dataDir)
				.filter((d) => /^\d{4}$/.test(d) && Number(d) < jahr)
				.map(Number)
				.sort((a, b) => a - b)
		: [];
	const letztes = jahre.at(-1);
	return letztes === undefined
		? { firmen: [] }
		: { jahr: letztes, firmen: leseCsv(path.join(dataDir, String(letztes), 'firmen.csv')) };
}

/**
 * Neu und weggefallen gegenüber dem Vorjahr. Abgleich über osm_id, ersatzweise über
 * Name + Adresse: wandelt jemand in OSM einen Punkt in ein Gebäude um, ändert sich die
 * osm_id, die Firma ist aber dieselbe.
 */
export function vergleiche(
	aktuell: Firma[],
	alt: Record<string, string>[],
	hatVorjahr: boolean
): { neu: Firma[]; weg: Firma[] } {
	const schluessel = (f: Record<string, string>) =>
		vergleichsSchluessel(f.name ?? '', f.strasse ?? '', f.hausnummer ?? '');
	const alteIds = new Set(alt.map((z) => z.osm_id));
	const alteSchluessel = new Set(alt.map(schluessel));
	const neueIds = new Set(aktuell.map((f) => f.osm_id));
	const neueSchluessel = new Set(aktuell.map(schluessel));
	return {
		neu: hatVorjahr
			? aktuell.filter((f) => !alteIds.has(f.osm_id) && !alteSchluessel.has(schluessel(f)))
			: [],
		weg: alt.filter((z) => !neueIds.has(z.osm_id) && !neueSchluessel.has(schluessel(z))) as Firma[]
	};
}
