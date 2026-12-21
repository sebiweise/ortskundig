/**
 * Liest Kontaktdaten aus dem Impressum der Firmen-Websites: Startseite laden,
 * Link auf „Impressum“ suchen (sonst /impressum probieren), Text extrahieren
 * und daraus E-Mail, Telefon und Geschäftsführer/Inhaber ziehen.
 */
import { parse, type HTMLElement } from 'node-html-parser';
import { browserAgent } from './agent.ts';
import { RobotsCache } from './robots.ts';
import type { Firma } from './typen.ts';

const TIMEOUT_MS = 15_000;
const MAX_BYTES = 2_000_000;

export interface ImpressumErgebnis {
	email?: string;
	telefon?: string;
	kontaktperson?: string;
	impressum_url?: string;
	impressum_status:
		| 'ok'
		| 'kein Impressum gefunden'
		| 'Website nicht erreichbar'
		| 'robots.txt verbietet Abruf'
		| 'nicht geprüft (Zeitlimit)';
}

/** Liest höchstens `max` Bytes und bricht den Download danach ab. */
export async function liesBegrenzt(res: Response, max: number): Promise<Uint8Array> {
	if (!res.body) return new Uint8Array();
	const reader = res.body.getReader();
	const teile: Uint8Array[] = [];
	let laenge = 0;
	while (laenge < max) {
		const { done, value } = await reader.read();
		if (done) break;
		teile.push(value);
		laenge += value.length;
	}
	await reader.cancel().catch(() => undefined);
	const bytes = new Uint8Array(Math.min(laenge, max));
	let pos = 0;
	for (const t of teile) {
		const stueck = t.subarray(0, bytes.length - pos);
		bytes.set(stueck, pos);
		pos += stueck.length;
		if (pos >= bytes.length) break;
	}
	return bytes;
}

async function hole(url: string): Promise<{ url: string; html: string } | undefined> {
	try {
		const res = await fetch(url, {
			headers: { 'User-Agent': browserAgent(), 'Accept-Language': 'de' },
			redirect: 'follow',
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});
		const typ = res.headers.get('content-type') ?? 'text/html';
		if (!res.ok || !typ.includes('html')) return undefined;
		const bytes = await liesBegrenzt(res, MAX_BYTES);
		const charset = /charset=([\w-]+)/i.exec(typ)?.[1] ?? 'utf-8';
		let html: string;
		try {
			html = new TextDecoder(charset).decode(bytes);
		} catch {
			html = new TextDecoder('utf-8').decode(bytes);
		}
		return { url: res.url, html };
	} catch {
		return undefined; // Website nicht erreichbar ist normal
	}
}

function dom(html: string): HTMLElement {
	return parse(html, { blockTextElements: { script: false, style: false, noscript: false } });
}

export function text(root: HTMLElement): string {
	return root.structuredText
		.replaceAll('\u00a0', ' ')
		.split('\n')
		.map((z) => z.replace(/[ \t]+/g, ' ').trim())
		.filter(Boolean)
		.join('\n');
}

const EMAIL_RE =
	/[A-Za-z0-9._%+-]+\s*(?:@|\(at\)|\[at\]|\{at\}|\s+at\s+)\s*[A-Za-z0-9.-]+\s*(?:\.|\(dot\)|\[dot\]|\s+dot\s+)\s*[A-Za-z]{2,}/gi;
const TEL_RE = /(?:Telefon|Tel\.?|Fon|Phone)\s*[:.]?\s*(\+?\d[\d\s/().-]{5,}\d)/i;
const NAME = String.raw`(?:(?:Dr|Dipl|Prof)\.[^\n]{0,10}\s)?[A-ZÄÖÜ][a-zäöüß]+(?:[- ][A-ZÄÖÜ][a-zäöüß.]+){1,3}`;
const PERSON_RE = new RegExp(
	String.raw`(?:Geschäftsführ(?:er|erin|ung)|\bCEO\b|Inhaber(?:in)?|Vertreten durch|Vertretungsberechtigt(?:e[rn]?)?(?: Geschäftsführer)?|` +
		String.raw`Verantwortlich(?: für den Inhalt)?(?: nach| gem\.?| gemäß)?[^:\n]{0,30})\s*:?\s*\n?\s*` +
		String.raw`(${NAME}(?:\s*(?:,|und|&)\s*${NAME})*)`,
	'g'
);
/** Berufsbezeichnungen vor oder hinter dem Namen, z. B. „Rechtsanwälte …“, „… Modistenmeisterin“. */
const BERUF =
	/(?:^|\s)(?:Rechtsanw(?:alt|ältin|älte)|Steuerberater(?:in)?|Notar(?:in)?|Zahnärzt(?:in|e)?|Ärzt(?:in|e)|Apotheker(?:in)?|Architekt(?:in)?|Inh\.|[A-ZÄÖÜ][a-zäöüß]*meister(?:in)?)(?=\s|$)/g;
/** Wörter, die in Personennamen nicht vorkommen (Abteilungen, Englisch, Marketing). */
const KEIN_NAME =
	/\b(?:Digital|Customer|Interaction|Marketing|Management|Service|Team|Abteilung|Kundenservice|Online|Group|Holding|Media|Sales|Support|Partner|Unternehmen|Geschäftsführung|Fragen|Verarbeitung|Verantwortlicher?)\b/;

/** Fließtext statt Name, z. B. „Eine Weitergabe …“ aus der Datenschutzerklärung. */
const SATZANFANG =
	/^(?:Der|Die|Das|Den|Dem|Des|Ein|Eine[mnrs]?|Diese[mnrs]?|Alle|Jede[mnrs]?|Keine|Für|Bei|Mit|Wir|Sie|Unsere?)\s/;

/** Bereinigt eine erkannte Kontaktperson; leerer String, wenn es kein Name ist. */
export function bereinigePerson(roh: string): string {
	const k = roh
		// Satzende: „… Thomas Wegner. Die Rechtsanwälte“ → „… Thomas Wegner“. Nur vor typischen
		// Satzanfängen schneiden, damit Initialen („Linda M. Ismail“) und Titel („Dr. med.“) bleiben.
		.replace(
			/\.\s+(?:Die|Der|Das|Wir|Sie|Unser\w*|Alle|Es|Bei|Für|Kontakt|Telefon|Tel|E-?Mail|Anschrift|Registergericht|USt)\b.*$/s,
			''
		)
		.replace(BERUF, ' ')
		.replace(/^\s*(?:(?:Geschäftsführer(?:in)?|Inhaber(?:in)?|Nachfolger(?:in)?)\s+)+/, '')
		.replace(/^\s*(?:Herrn?|Frau)\s+/, '')
		// angehängte Anschrift: „Kirstin Haarich, Hans-Böckler Str“
		.replace(/,\s*[^,]*\s(?:Str|Straße|Weg|Ring|Allee|Platz)\b.*$/s, '')
		.replace(/\s{2,}/g, ' ')
		.replace(/^[\s,.&]+|[\s,.&]+$/g, '')
		.replace(/^(?:und|&)\s+|\s+(?:und|&)$/g, '');
	if (SATZANFANG.test(k) || KEIN_NAME.test(k) || SCHLECHTE_PERSON.test(k) || k.length > 80)
		return '';
	// Mindestens Vor- und Nachname.
	return /^\S+\s+\S+/.test(k) ? k : '';
}

/** Erste Person aus „A, B und C“ – für die Anrede im Anschreiben. */
export function anredeName(kontaktperson: string): string {
	return kontaktperson.split(/\s*(?:,|\bund\b|&|\/)\s*/)[0]?.trim() ?? '';
}

const SCHLECHTE_PERSON =
	/(\bGmb|mbH|\bAG\b|\bKG\b|\bOHG\b|\bUG\b|\be\. ?V\b|Gesetz|Straße|Str\.|Postfach|Amtsgericht|Telefon|Gesellschaft|Deutschland|Impressum|Inhalt|Redaktion|Datenschutz|Vorstand)/;

function normalisiereEmail(e: string): string {
	return e
		.replace(/\s*(\(at\)|\[at\]|\{at\}|\s+at\s+)\s*/i, '@')
		.replace(/\s*(\(dot\)|\[dot\]|\s+dot\s+)\s*/gi, '.')
		.replaceAll(' ', '')
		.toLowerCase();
}

function domain(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, '');
	} catch {
		return '';
	}
}

/** Kontaktdaten aus dem Text eines Impressums ziehen. */
export function werteAus(
	inhalt: string,
	basisUrl: string
): Pick<ImpressumErgebnis, 'email' | 'telefon' | 'kontaktperson'> {
	const erg = { email: '', telefon: '', kontaktperson: '' };

	const mails = [...inhalt.matchAll(EMAIL_RE)]
		.map((m) => normalisiereEmail(m[0]))
		.filter(
			(e) => e.includes('@') && !/\.(png|jpe?g|gif|svg|webp)$/.test(e) && !e.includes('example')
		);
	if (mails.length) {
		const dom = domain(basisUrl);
		const basis = dom.split('.').length > 2 ? dom.split('.').slice(1).join('.') : dom;
		const eigene = mails.filter((m) => basis && m.split('@')[1].endsWith(basis));
		const kandidaten = eigene.length ? eigene : mails;
		erg.email =
			kandidaten.find((m) => !/^(datenschutz|privacy|webmaster|noreply|no-reply)@/.test(m)) ??
			kandidaten[0];
	}

	const tel = TEL_RE.exec(inhalt);
	if (tel) erg.telefon = tel[1].replace(/\s+/g, ' ').trim();

	for (const m of inhalt.matchAll(PERSON_RE)) {
		const kandidat = bereinigePerson(m[1]);
		if (kandidat) {
			erg.kontaktperson = kandidat;
			break;
		}
	}
	return erg;
}

const IMPRESSUM_LINK = /impressum|imprint|legal[-_ ]?notice/i;
const IMPRESSUM_TEXT = /impressum|angaben gem|§\s*5|anbieterkennzeichnung/i;

type Fehlschlag = 'Website nicht erreichbar' | 'robots.txt verbietet Abruf';

/** Startseite und, wenn vorhanden, Impressum einer Website als Text. */
async function ladeSeiten(
	website: string,
	robots: RobotsCache
): Promise<
	Fehlschlag | { start: { url: string; text: string }; impressum?: { url: string; text: string } }
> {
	let url = website.trim();
	if (!/^https?:\/\//.test(url)) url = `https://${url}`;
	try {
		if (!(await robots.erlaubt(url))) return 'robots.txt verbietet Abruf';
	} catch {
		return 'Website nicht erreichbar'; // ungültige URL
	}
	const seite1 = await hole(url);
	if (!seite1) return 'Website nicht erreichbar';

	const root = dom(seite1.html);
	const start = { url: seite1.url, text: text(root) };
	const link = root
		.querySelectorAll('a')
		.find((a) => IMPRESSUM_LINK.test(`${a.getAttribute('href') ?? ''} ${a.text}`))
		?.getAttribute('href');

	const kandidaten: string[] = [];
	for (const href of [link, '/impressum', '/impressum/', '/impressum.html']) {
		if (!href) continue;
		try {
			const abs = new URL(href.trim(), start.url).href;
			if (abs.startsWith('http') && !kandidaten.includes(abs)) kandidaten.push(abs);
		} catch {
			// ungültiger Link
		}
	}
	for (const k of kandidaten) {
		if (!(await robots.erlaubt(k))) continue;
		const seite = await hole(k);
		if (!seite) continue;
		const inhalt = text(dom(seite.html));
		if (IMPRESSUM_TEXT.test(inhalt)) {
			return { start, impressum: { url: seite.url, text: inhalt } };
		}
	}
	return { start };
}

export async function liesImpressum(
	website: string,
	robots = new RobotsCache(browserAgent())
): Promise<ImpressumErgebnis> {
	const seiten = await ladeSeiten(website, robots);
	if (typeof seiten === 'string') return { impressum_status: seiten };
	const { start, impressum } = seiten;
	if (impressum) {
		return {
			...werteAus(impressum.text, impressum.url),
			impressum_url: impressum.url,
			impressum_status: 'ok'
		};
	}
	// Oft steht das Impressum im Footer der Startseite.
	return {
		...werteAus(start.text, start.url),
		impressum_url: '',
		impressum_status: 'kein Impressum gefunden'
	};
}

export type AnschriftStatus = 'Adresse bestätigt' | 'Adresse nicht auf der Website' | Fehlschlag;

/** Steht „Straße Hausnummer“ im Text? Zusätze (62a) und Bereiche (15-18) zählen als erste Nummer. */
export function enthaeltAnschrift(inhalt: string, strasse: string, hausnummer: string): boolean {
	const norm = (s: string) =>
		s
			.toLowerCase()
			.replaceAll('ß', 'ss')
			.replace(/str(?:\.|asse)?(?![a-zäöü])/g, ' strasse ')
			.replace(/[^a-z0-9äöü]+/g, ' ')
			.trim();
	const nummer = /^\d+/.exec(hausnummer)?.[0];
	const name = norm(strasse);
	if (!nummer || !name) return false;
	return new RegExp(`(?:^| )${name} ${nummer}(?!\\d)`).test(norm(inhalt));
}

/** Prüft, ob die Anschrift im Impressum oder auf der Startseite der Website steht. */
export async function pruefeAnschrift(
	website: string,
	strasse: string,
	hausnummer: string,
	robots = new RobotsCache(browserAgent())
): Promise<AnschriftStatus> {
	const seiten = await ladeSeiten(website, robots);
	if (typeof seiten === 'string') return seiten;
	return [seiten.impressum, seiten.start].some(
		(s) => s && enthaeltAnschrift(s.text, strasse, hausnummer)
	)
		? 'Adresse bestätigt'
		: 'Adresse nicht auf der Website';
}

export interface LeseOptionen {
	parallel?: number;
	/** Gesamtbudget: danach werden keine neuen Websites mehr angefangen. */
	budgetMs?: number;
}

/**
 * Alle Websites mit begrenzter Parallelität abfragen. Ist das Zeitbudget aufgebraucht,
 * bekommen die restlichen Websites den Status „nicht geprüft (Zeitlimit)“, damit der Job
 * nicht am Job-Timeout scheitert und die Liste trotzdem entsteht.
 */
export async function liesAlle(
	websites: string[],
	{ parallel = 8, budgetMs = 12 * 60_000 }: LeseOptionen = {}
): Promise<Map<string, ImpressumErgebnis>> {
	const offen = [...new Set(websites.filter(Boolean))].sort();
	const ergebnisse = new Map<string, ImpressumErgebnis>();
	const robots = new RobotsCache(browserAgent());
	const ende = Date.now() + budgetMs;
	const arbeiter = async () => {
		for (let w = offen.shift(); w !== undefined; w = offen.shift()) {
			ergebnisse.set(
				w,
				Date.now() < ende
					? await liesImpressum(w, robots)
					: { impressum_status: 'nicht geprüft (Zeitlimit)' }
			);
		}
	};
	await Promise.all(Array.from({ length: parallel }, arbeiter));
	return ergebnisse;
}

/** Ab so vielen Firmen mit derselben Website gilt deren Impressum als das der Zentrale. */
const ZENTRALE_AB = 3;

/**
 * Ergebnisse auf die Firmen übertragen: Impressum füllt nur leere Felder. `kontakt_quelle`
 * sagt, woher die Kontaktdaten stammen; bei Ketten und von mehreren Filialen geteilten
 * Websites ist es das Impressum der Zentrale, nicht der Filiale vor Ort.
 */
export function wendeImpressumAn(
	firmen: Firma[],
	ergebnisse: Map<string, ImpressumErgebnis>
): void {
	const domain = (w: string) => {
		try {
			return new URL(/^https?:\/\//.test(w) ? w : `https://${w}`).hostname.replace(/^www\./, '');
		} catch {
			return w;
		}
	};
	const proDomain = new Map<string, number>();
	for (const f of firmen)
		if (f.website) proDomain.set(domain(f.website), (proDomain.get(domain(f.website)) ?? 0) + 1);

	for (const f of firmen) {
		f.kontakt_quelle ||= f.email || f.telefon ? 'OSM' : '';
		const r = ergebnisse.get(f.website);
		if (!r) continue;
		f.impressum_url = r.impressum_url ?? '';
		f.impressum_status = r.impressum_status;
		const vorher = [f.kontaktperson, f.email, f.telefon].join('|');
		f.kontaktperson ||= r.kontaktperson ?? '';
		f.email ||= r.email ?? '';
		f.telefon ||= r.telefon ?? '';
		if ([f.kontaktperson, f.email, f.telefon].join('|') === vorher) continue;
		const zentrale = !!f.kette || (proDomain.get(domain(f.website)) ?? 0) >= ZENTRALE_AB;
		const label = zentrale ? 'Impressum (Zentrale)' : 'Impressum';
		f.kontakt_quelle = f.kontakt_quelle ? `${f.kontakt_quelle} + ${label}` : label;
	}
}
