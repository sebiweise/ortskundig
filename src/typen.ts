/** Spalten der Firmenliste, in der Reihenfolge von CSV und Excel. */
export const FELDER = [
	'prioritaet',
	'name',
	'kette',
	'kategorie',
	'strasse',
	'hausnummer',
	'plz',
	'ort',
	'bezirk',
	'kontaktperson',
	'anrede_name',
	'briefanrede',
	'kontakt_quelle',
	'email',
	'telefon',
	'website',
	'impressum_url',
	'impressum_status',
	'ansprechpartner',
	'notiz',
	'gespendet_zuletzt',
	'quelle',
	'osm_id',
	'osm_link',
	'lat',
	'lon'
] as const;

export type Feld = (typeof FELDER)[number];
export type Firma = Record<Feld, string>;

export interface Config {
	stadt: string;
	stadtteile: string[];
	gebiet_datei: string;
	amenity: string[];
	tourism: string[];
	ausschluss_namen: string[];
	/** Kategorien wie "office=government", die keine Spender sind. */
	ausschluss_kategorien: string[];
	/** Ort für alle Einträge ohne addr:city, z. B. "Langenfeld". */
	ort: string;
	/** PLZ, wenn weder OSM noch eine Nachbaradresse eine liefert (nur bei Orten mit einer PLZ). */
	plz_standard?: string;
	/**
	 * Geofabrik-Auszug, der das Gebiet enthält, z. B.
	 * "europe/germany/nordrhein-westfalen/duesseldorf-regbez". Fehlt er, wird Overpass gefragt.
	 */
	geofabrik?: string;
	/** Wer anfragt (Verein, E-Mail) – steht im User-Agent für Server-Betreiber. */
	kontakt?: string;
	/** Impressen der Websites auslesen (Standard: ja). */
	impressum: boolean;
	/** Firmen aus Overture Maps, die in OSM fehlen, in vorschlaege.csv vorschlagen (Standard: nein). */
	overture: boolean;
	/** Überschrift im Bericht, z. B. „Firmenliste Haussammlung“. */
	titel: string;
	/** Sammelbezirke: Bezirk → Straßen (optional mit Hausnummernbereich, z. B. "Hauptstraße 1-99"). */
	bezirke: Record<string, string[]>;
	/** false = Bezirke nur auf der Karte zeigen, Firmen keinem Bezirk zuordnen. */
	firmen_nach_bezirk: boolean;
	/** GeoJSON mit Bezirkslinien/-flächen (Eigenschaft „bezirk“), relativ zum Verzeichnis. */
	bezirke_karte?: string;
	/** Höchster Abstand in Metern zwischen Firma und Bezirkslinie (Standard 60). */
	bezirke_abstand: number;
}

/** Ein Element aus der Overpass-Antwort (`out center tags`). */
export interface OsmElement {
	type: 'node' | 'way' | 'relation';
	id: number;
	lat?: number;
	lon?: number;
	center?: { lat: number; lon: number };
	tags?: Record<string, string>;
}

export function leereFirma(): Firma {
	return Object.fromEntries(FELDER.map((f) => [f, ''])) as Firma;
}
