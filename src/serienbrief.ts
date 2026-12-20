import type { Firma } from './typen.ts';

/** Spalten für den Seriendruck in Word („Sendungen → Empfänger auswählen → Vorhandene Liste“). */
export const SERIENBRIEF_FELDER = [
	'firma',
	'zu_haenden',
	'strasse',
	'plz_ort',
	'anrede',
	'dank',
	'email',
	'bezirk',
	'prioritaet',
	'osm_id'
] as const;

export type SerienbriefZeile = Record<(typeof SERIENBRIEF_FELDER)[number], string>;

/**
 * Empfänger für den Spendenbrief. Nur Firmen mit Postadresse. Die Anrede bleibt neutral, weil
 * sich das Geschlecht aus einem Namen nicht sicher ablesen lässt; „briefanrede“ aus
 * ergaenzungen.csv geht vor.
 */
export function serienbrief(firmen: Firma[], jahr: number): SerienbriefZeile[] {
	return firmen
		.filter((f) => f.strasse && (f.plz || f.ort))
		.map((f) => ({
			firma: f.name,
			zu_haenden: f.anrede_name ? `z. Hd. ${f.anrede_name}` : '',
			strasse: `${f.strasse} ${f.hausnummer}`.trim(),
			plz_ort: `${f.plz} ${f.ort}`.trim(),
			anrede:
				f.briefanrede ||
				(f.anrede_name ? `Guten Tag ${f.anrede_name},` : 'Sehr geehrte Damen und Herren,'),
			dank:
				f.gespendet_zuletzt && Number(f.gespendet_zuletzt) >= jahr - 2
					? `vielen Dank für Ihre Unterstützung im Jahr ${f.gespendet_zuletzt}!`
					: '',
			email: f.email,
			bezirk: f.bezirk,
			prioritaet: f.prioritaet,
			osm_id: f.osm_id
		}));
}
