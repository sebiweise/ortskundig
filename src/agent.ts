/**
 * User-Agent für alle Abrufe. Server-Betreiber (Overpass, Geofabrik, Websites) sollen sehen,
 * welches Tool anfragt und wen sie bei Problemen erreichen: `kontakt` aus der Config,
 * z. B. „Förderverein XY, verein@example.org“.
 */
export const PROJEKT_URL = 'https://github.com/sebiweise/ortskundig';
export const VERSION = '1.1.0';

let kontakt = '';

export function setzeKontakt(wert: string | undefined): void {
	kontakt = (wert ?? '').replace(/[\r\n()]/g, ' ').trim();
}

/** Für APIs und Downloads (Overpass, Geofabrik). */
export function userAgent(): string {
	return `ortskundig/${VERSION} (+${PROJEKT_URL}${kontakt ? `; ${kontakt}` : ''})`;
}

/** Für Websites: im üblichen Browser-kompatiblen Format, damit Server die Seite ausliefern. */
export function browserAgent(): string {
	return `Mozilla/5.0 (compatible; ${userAgent()})`;
}
