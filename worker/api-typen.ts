/** Antworten von /_/api/… – gemeinsam für Worker und Oberfläche (worker/app). */

/** Kennzahlen aus lauf.json, so wie ortskundig sie schreibt. */
export interface LaufInfo {
	titel?: string;
	jahr?: number;
	erstellt?: string;
	firmen?: number;
	neu?: number;
	weggefallen?: number;
	mit_email?: number;
	prioritaet_a?: number;
	bezirke?: Record<string, number>;
}

export interface Datei {
	/** Pfad im Speicher; zugleich die Adresse zum Herunterladen (/<key>). */
	key: string;
	name: string;
	/** „Excel-Liste“, „Serienbrief (Word)“, „Bericht“, „Kartendaten“ … oder fehlt. */
	art?: string;
	groesse: number;
	/** ISO-Zeit */
	hochgeladen?: string;
}

export interface Jahrgang {
	liste: string;
	jahr: string;
	titel: string;
	/** ISO-Zeit aus lauf.json, sonst Zeitpunkt des Hochladens */
	erstellt?: string;
	lauf?: LaufInfo;
	dateien: Datei[];
	karte: boolean;
	bezirke: boolean;
}

/** /_/api/ich – wer ist angemeldet (für den Avatar im Header) */
export interface Ich {
	email: string;
}

export interface Uebersicht {
	email: string;
	jahrgaenge: Jahrgang[];
	/** Dateien außerhalb von <liste>/<jahr>/ */
	weitere: Datei[];
}

export interface JahrDetails extends Jahrgang {
	/** bericht.md ohne die erste Überschrift (die steckt in titel); fehlt ohne Bericht. */
	bericht?: string;
}
