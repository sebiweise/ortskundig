import { readFileSync } from 'node:fs';
import { pruefeBezirke } from './bezirke.ts';
import type { Config } from './typen.ts';

/** Prüft die Config (ortskundig.json) und liefert klare Fehlermeldungen statt späterer Folgefehler. */
export function pruefeConfig(roh: unknown): Config {
	const fehler: string[] = [];
	if (typeof roh !== 'object' || roh === null || Array.isArray(roh)) {
		throw new Error('Config: erwartet ein Objekt ({ … }).');
	}
	const c = roh as Record<string, unknown>;

	const text = (k: string, pflicht: boolean) => {
		const v = c[k];
		if (v === undefined && !pflicht) return undefined;
		if (typeof v !== 'string' || (pflicht && !v.trim())) {
			fehler.push(`„${k}“ muss ein ${pflicht ? 'nicht leerer ' : ''}Text sein.`);
			return '';
		}
		return v.trim();
	};
	const liste = (k: string) => {
		const v = c[k] ?? [];
		if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !x.trim())) {
			fehler.push(`„${k}“ muss eine Liste von Texten sein, z. B. ["a", "b"].`);
			return [];
		}
		return v.map((x: string) => x.trim());
	};

	const cfg: Config = {
		stadt: text('stadt', true) ?? '',
		stadtteile: liste('stadtteile'),
		gebiet_datei: text('gebiet_datei', false) || 'gebiet.geojson',
		amenity: liste('amenity'),
		tourism: liste('tourism'),
		ausschluss_namen: liste('ausschluss_namen'),
		ausschluss_kategorien: liste('ausschluss_kategorien'),
		ort: text('ort', false) ?? '',
		plz_standard: text('plz_standard', false),
		geofabrik: text('geofabrik', false),
		kontakt: text('kontakt', false),
		impressum: c.impressum === undefined ? true : (c.impressum as boolean),
		overture: c.overture === undefined ? false : (c.overture as boolean),
		titel: text('titel', false) || 'Firmenliste',
		bezirke: {},
		firmen_nach_bezirk:
			c.firmen_nach_bezirk === undefined ? true : (c.firmen_nach_bezirk as boolean),
		bezirke_karte: text('bezirke_karte', false) || undefined,
		bezirke_abstand: c.bezirke_abstand === undefined ? 60 : (c.bezirke_abstand as number)
	};
	if (
		typeof cfg.bezirke_abstand !== 'number' ||
		!(cfg.bezirke_abstand >= 5 && cfg.bezirke_abstand <= 500)
	) {
		fehler.push('„bezirke_abstand“ muss eine Zahl zwischen 5 und 500 (Meter) sein.');
	}
	if (typeof cfg.firmen_nach_bezirk !== 'boolean') {
		fehler.push('„firmen_nach_bezirk“ muss true oder false sein (ohne Anführungszeichen).');
	}
	if (c.bezirke !== undefined) {
		const b = c.bezirke;
		const ok =
			typeof b === 'object' &&
			b !== null &&
			!Array.isArray(b) &&
			Object.entries(b).every(
				([k, v]) =>
					k.trim() &&
					Array.isArray(v) &&
					v.length > 0 &&
					v.every((x) => typeof x === 'string' && x.trim())
			);
		if (ok) {
			cfg.bezirke = Object.fromEntries(
				Object.entries(b as Record<string, string[]>).map(([k, v]) => [
					k.trim(),
					v.map((x) => x.trim())
				])
			);
			fehler.push(...pruefeBezirke(cfg.bezirke, !!cfg.bezirke_karte));
		} else {
			fehler.push(
				'„bezirke“ muss die Form { "Bezirk": ["Straße", "Straße 1-99"] } haben (jeder Bezirk mit mindestens einer Straße).'
			);
		}
	}
	if (typeof cfg.impressum !== 'boolean') fehler.push('„impressum“ muss true oder false sein.');
	if (typeof cfg.overture !== 'boolean') fehler.push('„overture“ muss true oder false sein.');
	else if (cfg.overture && !cfg.geofabrik)
		fehler.push('„overture“ braucht auch „geofabrik“ (daraus kommt die Grenze des Gebiets).');
	if (cfg.geofabrik && !/^[a-z0-9-]+(\/[a-z0-9-]+)*$/.test(cfg.geofabrik)) {
		fehler.push(
			'„geofabrik“ muss ein Pfad von download.geofabrik.de ohne Endung sein, z. B. "europe/germany/bremen".'
		);
	}

	if (cfg.plz_standard && !/^\d{5}$/.test(cfg.plz_standard)) {
		fehler.push('„plz_standard“ muss eine fünfstellige PLZ sein oder fehlen.');
	}
	// Werte landen in Overpass-Regex und -Strings: Anführungszeichen würden die Abfrage brechen.
	for (const [k, werte] of Object.entries({
		stadt: [cfg.stadt],
		stadtteile: cfg.stadtteile,
		amenity: cfg.amenity,
		tourism: cfg.tourism
	})) {
		if (werte.some((w) => /["\\]/.test(w))) fehler.push(`„${k}“ darf keine " oder \\ enthalten.`);
	}
	for (const k of cfg.ausschluss_kategorien) {
		if (!/^[a-z_:]+=[^=]+$/.test(k)) {
			fehler.push(
				`„ausschluss_kategorien“: „${k}“ hat nicht die Form schlüssel=wert (z. B. office=government).`
			);
		}
	}
	const bekannt = new Set([...Object.keys(cfg), '_hinweis', '$schema']);
	const unbekannt = Object.keys(c).filter((k) => !bekannt.has(k));
	if (unbekannt.length) fehler.push(`Unbekannte Einträge (Tippfehler?): ${unbekannt.join(', ')}`);

	if (fehler.length) throw new Error(`Die Config ist fehlerhaft:\n- ${fehler.join('\n- ')}`);
	return cfg;
}

export function ladeConfig(datei: string): Config {
	let json: unknown;
	try {
		json = JSON.parse(readFileSync(datei, 'utf8'));
	} catch (e) {
		throw new Error(`${datei} lässt sich nicht lesen: ${(e as Error).message}`, {
			cause: e
		});
	}
	return pruefeConfig(json);
}
