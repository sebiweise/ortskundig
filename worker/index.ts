/**
 * ortskundig-Worker: liefert die Listen aus einem R2-Bucket aus – nur an Personen, die sich über
 * Cloudflare Access angemeldet haben. Gedacht für workers.dev-Adressen, wenn keine eigene Domain
 * vor dem Bucket liegt.
 *
 * Sicherheit:
 * - Ohne ACCESS_TEAM_DOMAIN und ACCESS_AUD liefert der Worker nichts aus (503).
 * - Jede Anfrage braucht ein gültiges Access-Token (Header Cf-Access-Jwt-Assertion): Signatur
 *   RS256 mit den öffentlichen Schlüsseln des Access-Teams, passender Aussteller, passende
 *   Anwendung (aud), nicht abgelaufen. Damit bleibt die Liste geschützt, selbst wenn Access
 *   versehentlich abgeschaltet wird.
 * - Keine Zwischenspeicherung (Cache-Control: private, no-store).
 */

import paket from '../package.json' with { type: 'json' };
import { githubSpeicher } from './github.ts';

/** Version aus package.json; wrangler bündelt sie beim Deploy mit ein. */
export const VERSION: string = paket.version;

/** Ausschnitt der R2-Schnittstelle, den der Worker nutzt. */
export interface R2ObjektInhalt {
	body: ReadableStream;
	size: number;
	httpEtag: string;
	httpMetadata?: { contentType?: string; contentDisposition?: string };
}
export interface R2Liste {
	objects: { key: string; size: number; uploaded?: Date }[];
	truncated: boolean;
	cursor?: string;
}
export interface R2Speicher {
	get(key: string): Promise<R2ObjektInhalt | null>;
	list(optionen: { prefix?: string; cursor?: string }): Promise<R2Liste>;
}
export interface Env {
	/** R2-Bucket – entfällt, wenn die Dateien per GitHub-App aus dem Repo kommen. */
	LISTEN?: R2Speicher;
	/** Quelle GitHub: App-ID, privater Schlüssel (Secret), Repo „besitzer/name“, Branch, Ordner. */
	GITHUB_APP_ID?: string;
	GITHUB_APP_SCHLUESSEL?: string;
	GITHUB_REPO?: string;
	GITHUB_REF?: string;
	GITHUB_VERZEICHNIS?: string;
	/** z. B. „meinverein.cloudflareaccess.com“ */
	ACCESS_TEAM_DOMAIN?: string;
	/** „Application Audience (AUD) Tag“ der Access-Anwendung */
	ACCESS_AUD?: string;
}

interface Jwk extends JsonWebKey {
	kid?: string;
}

/** GitHub, wenn eingerichtet, sonst R2; ohne beides gibt es nichts auszuliefern. */
function speicher(env: Env): R2Speicher | undefined {
	if (env.GITHUB_APP_ID && env.GITHUB_APP_SCHLUESSEL && env.GITHUB_REPO) {
		return githubSpeicher({
			appId: env.GITHUB_APP_ID,
			schluessel: env.GITHUB_APP_SCHLUESSEL,
			repo: env.GITHUB_REPO,
			ref: env.GITHUB_REF || 'main',
			verzeichnis: env.GITHUB_VERZEICHNIS || '.'
		});
	}
	return env.LISTEN;
}

const SCHLUESSEL_TTL_MS = 60 * 60 * 1000;
/** Mindestabstand für erzwungenes Nachladen (unbekannte kid), damit Tokens mit erfundener
 * kid den Schlüsseldienst nicht bei jeder Anfrage treffen. */
const NACHLADEN_SPERRE_MS = 60 * 1000;
let schluesselCache: { team: string; keys: Jwk[]; bis: number; geladen: number } | undefined;

function base64url(text: string): Uint8Array<ArrayBuffer> {
	const b64 = text
		.replace(/-/g, '+')
		.replace(/_/g, '/')
		.padEnd(Math.ceil(text.length / 4) * 4, '=');
	return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function jsonTeil(text: string): Record<string, unknown> {
	return JSON.parse(new TextDecoder().decode(base64url(text))) as Record<string, unknown>;
}

async function schluessel(
	team: string,
	holen: typeof fetch,
	jetzt: number,
	neu = false
): Promise<Jwk[]> {
	const cache = schluesselCache?.team === team ? schluesselCache : undefined;
	if (cache && cache.bis > jetzt && (!neu || jetzt - cache.geladen < NACHLADEN_SPERRE_MS)) {
		return cache.keys;
	}
	const res = await holen(`https://${team}/cdn-cgi/access/certs`);
	if (!res.ok) throw new Error(`Access-Schlüssel nicht abrufbar (HTTP ${res.status})`);
	const { keys } = (await res.json()) as { keys: Jwk[] };
	schluesselCache = { team, keys, bis: jetzt + SCHLUESSEL_TTL_MS, geladen: jetzt };
	return keys;
}

/** Nur für Tests: Schlüssel-Cache leeren. */
export function leereSchluesselCache(): void {
	schluesselCache = undefined;
}

/** Prüft ein Cloudflare-Access-Token vollständig. Liefert die E-Mail oder undefined. */
export async function pruefeToken(
	token: string,
	team: string,
	aud: string,
	holen: typeof fetch = fetch,
	jetzt = Date.now()
): Promise<string | undefined> {
	const teile = token.split('.');
	if (teile.length !== 3) return undefined;
	let kopf: Record<string, unknown>;
	let inhalt: Record<string, unknown>;
	try {
		kopf = jsonTeil(teile[0]);
		inhalt = jsonTeil(teile[1]);
	} catch {
		return undefined;
	}
	if (kopf.alg !== 'RS256' || typeof kopf.kid !== 'string') return undefined;

	// Unbekannte kid: Schlüssel einmal neu laden (Access rotiert sie regelmäßig).
	let jwk = (await schluessel(team, holen, jetzt)).find((k) => k.kid === kopf.kid);
	jwk ??= (await schluessel(team, holen, jetzt, true)).find((k) => k.kid === kopf.kid);
	if (!jwk) return undefined;

	const reinesJwk: Jwk = { ...jwk };
	delete reinesJwk.kid;
	const key = await crypto.subtle.importKey(
		'jwk',
		reinesJwk,
		{ name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
		false,
		['verify']
	);
	const gueltig = await crypto.subtle.verify(
		'RSASSA-PKCS1-v1_5',
		key,
		base64url(teile[2]),
		new TextEncoder().encode(`${teile[0]}.${teile[1]}`)
	);
	if (!gueltig) return undefined;

	const auds = Array.isArray(inhalt.aud) ? inhalt.aud : [inhalt.aud];
	const sekunden = jetzt / 1000;
	if (inhalt.iss !== `https://${team}`) return undefined;
	if (!auds.includes(aud)) return undefined;
	if (typeof inhalt.exp !== 'number' || inhalt.exp <= sekunden) return undefined;
	if (typeof inhalt.nbf === 'number' && inhalt.nbf > sekunden + 60) return undefined;
	return typeof inhalt.email === 'string' ? inhalt.email : '';
}

const SICHERHEIT = {
	'Cache-Control': 'private, no-store',
	'X-Robots-Tag': 'noindex, nofollow',
	'X-Content-Type-Options': 'nosniff',
	'Referrer-Policy': 'no-referrer'
};

function antwort(status: number, text: string): Response {
	return new Response(text, {
		status,
		headers: { ...SICHERHEIT, 'Content-Type': 'text/plain; charset=utf-8' }
	});
}

const html = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

interface LaufInfo {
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

const link = (key: string) => `/${key.split('/').map(encodeURIComponent).join('/')}`;
const zahl = (n: unknown) => (typeof n === 'number' ? String(n) : '–');
const DATEIART: [RegExp, string][] = [
	[/\.xlsx$/, 'Excel-Liste'],
	[/serienbrief\.csv$/, 'Serienbrief (Word)'],
	[/bericht\.md$/, 'Bericht'],
	[/karte\.geojson$/, 'Kartendaten']
];

function seite(titel: string, inhalt: string, extraKopf = ''): string {
	return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${html(titel)}</title>${extraKopf}
<style>body{font-family:system-ui,sans-serif;max-width:52rem;margin:2rem auto;padding:0 1rem;line-height:1.45}
section{border:1px solid #ddd;border-radius:.5rem;padding:.25rem 1rem 1rem;margin:1rem 0}
.zahlen{display:flex;flex-wrap:wrap;gap:.5rem 1.5rem;margin:.5rem 0}.zahlen b{font-size:1.2rem}
small{color:#555}code{background:#f3f3f3;padding:0 .2rem;border-radius:.2rem}button{font:inherit;padding:.4rem .9rem;cursor:pointer}</style></head>
<body>${inhalt}<p><small>Erstellt mit <a href="https://github.com/sebiweise/ortskundig">ortskundig</a> <a href="https://github.com/sebiweise/ortskundig/releases/tag/v${html(VERSION)}">v${html(VERSION)}</a>. Daten: © OpenStreetMap-Mitwirkende, ODbL.</small></p></body></html>`;
}

function htmlAntwort(inhalt: string, extra: Record<string, string> = {}): Response {
	return new Response(inhalt, {
		headers: {
			...SICHERHEIT,
			'Content-Type': 'text/html; charset=utf-8',
			'Content-Security-Policy':
				"default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
			...extra
		}
	});
}

const pfadLink = (liste: string) => liste.split('/').map(encodeURIComponent).join('/');
const jahresLink = (liste: string, jahr: string) => `/_/jahr/${pfadLink(liste)}/${jahr}`;

async function leseLauf(
	speicherort: R2Speicher,
	dateien: R2Liste['objects']
): Promise<LaufInfo | undefined> {
	const laufDatei = dateien.find((d) => d.key.endsWith('/lauf.json'));
	if (!laufDatei) return undefined;
	try {
		return (await new Response((await speicherort.get(laufDatei.key))?.body).json()) as LaufInfo;
	} catch {
		return {};
	}
}

function erstelltAm(lauf: LaufInfo | undefined, dateien: R2Liste['objects']): string {
	const erstellt = lauf?.erstellt ? new Date(lauf.erstellt) : dateien[0]?.uploaded;
	return erstellt
		? erstellt.toLocaleString('de-DE', {
				dateStyle: 'medium',
				timeStyle: 'short',
				timeZone: 'Europe/Berlin'
			})
		: '';
}

function kennzahlen(lauf: LaufInfo | undefined): string {
	if (!lauf) return '';
	const bezirke = Object.entries(lauf.bezirke ?? {})
		.map(([b, n]) => `${html(b)}: ${zahl(n)}`)
		.join(' · ');
	return `<div class="zahlen"><span><b>${zahl(lauf.firmen)}</b> Firmen</span><span><b>${zahl(lauf.neu)}</b> neu</span><span><b>${zahl(lauf.weggefallen)}</b> weggefallen</span><span><b>${zahl(lauf.mit_email)}</b> mit E-Mail</span><span><b>${zahl(lauf.prioritaet_a)}</b> Priorität A</span></div>
${bezirke ? `<p><small>Bezirke: ${bezirke}</small></p>` : ''}`;
}

/** Listeneinträge für die Dateien eines Jahres; der Bericht öffnet die Jahresseite, Download daneben. */
function dateiListe(
	liste: string,
	jahr: string,
	dateien: R2Liste['objects'],
	aufJahresseite = false
): string {
	const eintraege = dateien
		.map((d) => ({ d, art: DATEIART.find(([re]) => re.test(d.key))?.[1] }))
		.filter((x) => x.art && !x.d.key.endsWith('.geojson'))
		.map(({ d, art }) =>
			d.key.endsWith('/bericht.md') && !aufJahresseite
				? `<li><a href="${jahresLink(liste, jahr)}">Bericht ansehen</a> <small>(<a href="${link(d.key)}">herunterladen</a>)</small></li>`
				: `<li><a href="${link(d.key)}">${html(art ?? '')}${aufJahresseite && art === 'Bericht' ? ' herunterladen' : ''}</a> <small>${html(d.key.split('/').at(-1) ?? '')}</small></li>`
		)
		.join('');
	const karte = dateien.some((d) => d.key.endsWith('/karte.geojson'))
		? `<li><a href="/_/karte/${pfadLink(liste)}/${jahr}">Karte</a></li>`
		: '';
	return eintraege + karte;
}

/**
 * Kleines Markdown für bericht.md: Überschriften, Listen, Absätze, **fett** und `code`.
 * Erst wird alles maskiert, dann werden nur diese Auszeichnungen ergänzt – Links und HTML aus
 * dem Bericht kommen nie als Markup an.
 */
export function markdownZuHtml(md: string): string {
	const inline = (text: string) =>
		text
			.split(/(`[^`]+`)/)
			.map((teil, i) =>
				i % 2
					? `<code>${html(teil.slice(1, -1))}</code>`
					: html(teil).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
			)
			.join('');
	const aus: string[] = [];
	let absatz: string[] = [];
	let liste: string[] = [];
	const schliessen = () => {
		if (absatz.length) aus.push(`<p>${inline(absatz.join(' '))}</p>`);
		if (liste.length) aus.push(`<ul>${liste.map((l) => `<li>${inline(l)}</li>`).join('')}</ul>`);
		absatz = [];
		liste = [];
	};
	for (const zeile of md.split(/\r?\n/)) {
		const ueberschrift = /^(#{1,6})\s+(.*)$/.exec(zeile);
		const punkt = /^\s*[-*]\s+(.*)$/.exec(zeile);
		if (ueberschrift) {
			schliessen();
			const ebene = Math.max(2, ueberschrift[1].length);
			aus.push(`<h${ebene}>${inline(ueberschrift[2])}</h${ebene}>`);
		} else if (punkt) {
			if (absatz.length) schliessen();
			liste.push(punkt[1]);
		} else if (!zeile.trim()) {
			schliessen();
		} else {
			if (liste.length) schliessen();
			absatz.push(zeile.trim());
		}
	}
	schliessen();
	return aus.join('\n');
}

const BERICHT_MAX = 512 * 1024;

/** Jahresseite: Bericht als Webseite, darüber die Dateien zum Herunterladen und die Karte. */
async function jahresseite(
	speicherort: R2Speicher,
	liste: string,
	jahr: string
): Promise<Response> {
	const { objects: dateien } = await speicherort.list({ prefix: `${liste}/${jahr}/` });
	if (!dateien.length) return antwort(404, 'Nicht gefunden.');
	const lauf = await leseLauf(speicherort, dateien);
	let bericht = '';
	const berichtDatei = dateien.find((d) => d.key.endsWith('/bericht.md'));
	if (berichtDatei && berichtDatei.size <= BERICHT_MAX) {
		const objekt = await speicherort.get(berichtDatei.key);
		if (objekt) bericht = await new Response(objekt.body).text();
	}
	// Die erste Überschrift des Berichts („## Firmenliste 2026“) wird zur Seitenüberschrift.
	const erste = /^\s*#{1,6}\s+(.*)\n?/.exec(bericht);
	const titel = erste?.[1].trim() || `${lauf?.titel ?? liste} ${jahr}`;
	if (erste) bericht = bericht.slice(erste[0].length);
	const inhalt = `<p><a href="/">← Übersicht</a></p><h1>${html(titel)}</h1>
<small>${html(liste)} · erstellt ${html(erstelltAm(lauf, dateien))}</small>
${bericht ? '' : kennzahlen(lauf)}
<section><h2>Dateien</h2><ul>${dateiListe(liste, jahr, dateien, true)}</ul></section>
${bericht ? `<article>${markdownZuHtml(bericht)}</article>` : '<p>Für dieses Jahr gibt es keinen Bericht.</p>'}`;
	return htmlAntwort(seite(titel, inhalt));
}

/**
 * Startseite: je Liste und Jahr eine Karte mit Kennzahlen aus lauf.json und den Dateien,
 * neueste Jahre zuerst. Dateien außerhalb von <liste>/<jahr>/ stehen unten.
 */
async function uebersicht(
	speicherort: R2Speicher,
	praefix: string,
	email: string
): Promise<Response> {
	const eintraege: R2Liste['objects'] = [];
	let cursor: string | undefined;
	do {
		const teil = await speicherort.list({ prefix: praefix, cursor });
		eintraege.push(...teil.objects);
		cursor = teil.truncated ? teil.cursor : undefined;
	} while (cursor && eintraege.length < 5000);

	const gruppen = new Map<string, { liste: string; jahr: string; dateien: R2Liste['objects'] }>();
	const weitere: R2Liste['objects'] = [];
	for (const o of eintraege) {
		const m = /^(.*)\/(\d{4})\/[^/]+$/.exec(o.key);
		if (!m) {
			weitere.push(o);
			continue;
		}
		const g = gruppen.get(`${m[1]}/${m[2]}`) ?? { liste: m[1], jahr: m[2], dateien: [] };
		g.dateien.push(o);
		gruppen.set(`${m[1]}/${m[2]}`, g);
	}
	const sortiert = [...gruppen.values()]
		.sort((a, b) => a.liste.localeCompare(b.liste, 'de') || b.jahr.localeCompare(a.jahr))
		.slice(0, 30);

	const abschnitte = await Promise.all(
		sortiert.map(async (g) => {
			const lauf = await leseLauf(speicherort, g.dateien);
			return `<section><h2><a href="${jahresLink(g.liste, g.jahr)}">${html(lauf?.titel ?? g.liste)} ${html(g.jahr)}</a></h2>
<small>${html(g.liste)} · erstellt ${html(erstelltAm(lauf, g.dateien))}</small>
${kennzahlen(lauf)}
<ul>${dateiListe(g.liste, g.jahr, g.dateien)}</ul></section>`;
		})
	);
	const rest = weitere
		.sort((a, b) => a.key.localeCompare(b.key, 'de'))
		.map(
			(o) =>
				`<li><a href="${link(o.key)}">${html(o.key)}</a> <small>(${Math.ceil(o.size / 1024)} KB${o.uploaded ? `, ${o.uploaded.toISOString().slice(0, 10)}` : ''})</small></li>`
		)
		.join('');
	return htmlAntwort(
		seite(
			'Listen',
			`<h1>Listen</h1><p>Angemeldet als ${html(email || 'unbekannt')}.</p>
${abschnitte.join('\n') || '<p>Noch keine Listen.</p>'}
${rest ? `<h2>Weitere Dateien</h2><ul>${rest}</ul>` : ''}`
		)
	);
}

const LEAFLET_JS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
const LEAFLET_CSS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';

/** Karte mit Leaflet und OSM-Kacheln; die Punkte kommen aus karte.geojson (ohne Kontaktdaten). */
export function kartenseite(liste: string, jahr: string): Response {
	const nonce = crypto.randomUUID().replaceAll('-', '');
	const daten = `${link(`${liste}/${jahr}/karte.geojson`)}`;
	const bezirke = `${link(`${liste}/${jahr}/bezirke.geojson`)}`;
	// Browser-Code ohne Template-Literale, damit nichts mit dem äußeren Template kollidiert.
	const skript = `const karte = L.map('karte');
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap-Mitwirkende' }).addTo(karte);
const el = document.getElementById('karte');
const prioFarbe = { A: '#c62828', B: '#ef6c00', C: '#1565c0' };
const bezirkFarbe = {};
const farbeFuer = (b) => {
	if (!b) return '#777';
	if (!bezirkFarbe[b]) bezirkFarbe[b] = 'hsl(' + Math.round((Object.keys(bezirkFarbe).length * 137.5) % 360) + ', 70%, 42%)';
	return bezirkFarbe[b];
};
const laden = (url) => fetch(url, { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null));
const auswahl = document.getElementById('faerbung');
Promise.all([laden(el.dataset.quelle), laden(el.dataset.bezirke)])
	.then(([firmen, bezirke]) => {
		const ebenen = {};
		let grenzen = null;
		if (bezirke && bezirke.features && bezirke.features.length) {
			const namen = [...new Set(bezirke.features.map((f) => f.properties.bezirk))].sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));
			namen.forEach(farbeFuer);
			const gruppe = L.geoJSON(bezirke, {
				style: (f) => (f.geometry.type.includes('Polygon')
					? { color: farbeFuer(f.properties.bezirk), weight: 1, fillOpacity: 0.18 }
					: { color: farbeFuer(f.properties.bezirk), weight: 5, opacity: 0.85 }),
				onEachFeature: (f, layer) => layer.bindTooltip('Bezirk ' + f.properties.bezirk, { sticky: true })
			});
			// Alles außerhalb der Bezirksflächen grau abdecken (Flächen als Aussparungen).
			const loecher = [];
			for (const f of bezirke.features) {
				const g = f.geometry;
				const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
				for (const poly of polys) loecher.push(poly[0].map((c) => [c[1], c[0]]));
			}
			const abdeckung = loecher.length
				? L.polygon([[[-85, -180], [-85, 180], [85, 180], [85, -180]], ...loecher], { stroke: false, fillColor: '#444', fillOpacity: 0.35, interactive: false })
				: null;
			const schilder = L.layerGroup();
			for (const name of namen) {
				const teile = bezirke.features.filter((f) => f.properties.bezirk === name);
				const flaeche = teile.find((f) => f.geometry.type.includes('Polygon')) || teile[0];
				const mitte = L.geoJSON(flaeche).getBounds().getCenter();
				const schild = document.createElement('div');
				schild.className = 'bezirk-schild';
				schild.textContent = name;
				schild.style.cssText = 'background:#fff;border:2px solid ' + farbeFuer(name) + ';color:' + farbeFuer(name) + ';font-weight:700;border-radius:4px;padding:0 4px;text-align:center;width:max-content';
				L.marker(mitte, { icon: L.divIcon({ html: schild, className: '', iconSize: null }), interactive: false }).addTo(schilder);
			}
			ebenen.Bezirke = L.layerGroup([gruppe, schilder]);
			if (abdeckung) ebenen['Außerhalb grau'] = abdeckung;
			grenzen = gruppe.getBounds();
			auswahl.value = 'bezirk';
		} else {
			auswahl.parentElement.hidden = true;
		}
		const punkte = L.geoJSON(firmen || { type: 'FeatureCollection', features: [] }, {
			pointToLayer: (f, ll) => L.circleMarker(ll, { radius: 6, weight: 1, color: '#222', fillOpacity: 0.9 }),
			onEachFeature: (f, layer) => {
				const p = f.properties, box = document.createElement('div');
				for (const [k, v] of [['', p.name], ['', p.adresse], ['Kategorie', p.kategorie], ['Bezirk', p.bezirk], ['Priorität', p.prioritaet], ['Zuletzt gespendet', p.gespendet_zuletzt]]) {
					if (!v) continue;
					const z = document.createElement(k ? 'div' : 'strong');
					z.textContent = k ? k + ': ' + v : v;
					box.append(z, document.createElement('br'));
				}
				layer.bindPopup(box);
			}
		});
		ebenen.Firmen = punkte;
		const einfaerben = () => punkte.eachLayer((l) => {
			const p = l.feature.properties;
			l.setStyle({ fillColor: auswahl.value === 'bezirk' ? farbeFuer(p.bezirk) : prioFarbe[(p.prioritaet || '').toUpperCase()] || '#777' });
		});
		auswahl.addEventListener('change', einfaerben);
		einfaerben();
		if (punkte.getLayers().length) grenzen = grenzen ? grenzen.extend(punkte.getBounds()) : punkte.getBounds();
		// Erst die Ansicht setzen, dann die Ebenen hinzufügen: Ohne Ansicht stellt Leaflet sie zurück und
		// zeichnet Flächen beim Laden womöglich, bevor der Renderer seine Grenzen kennt (undefined.min).
		if (grenzen) karte.fitBounds(grenzen, { padding: [20, 20] });
		else karte.setView([51.16, 10.45], 6);
		for (const ebene of Object.values(ebenen)) ebene.addTo(karte);
		L.control.layers(null, ebenen, { collapsed: false }).addTo(karte);
		if (!firmen) throw new Error('keine Firmen');
	})
	.catch((e) => {
		document.getElementById('fehler').textContent = 'Kartendaten nicht ladbar (' + e.message + ').';
		try { karte.getCenter(); } catch { karte.setView([51.16, 10.45], 6); }
	});`;
	const kopf = `<link rel="stylesheet" href="${LEAFLET_CSS}" integrity="sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=" crossorigin="">
<script src="${LEAFLET_JS}" integrity="sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=" crossorigin=""></script>`;
	const inhalt = `<p><a href="/">← Übersicht</a> · <a href="${jahresLink(liste, jahr)}">Jahr ${html(jahr)}</a></p><h1>Karte ${html(jahr)}</h1>
<p><small><label>Punkte färben nach <select id="faerbung"><option value="prioritaet">Priorität (A rot, B orange, C blau)</option><option value="bezirk">Bezirk</option></select></label></small></p>
<div id="karte" data-quelle="${html(daten)}" data-bezirke="${html(bezirke)}" style="height:75vh;border-radius:.5rem"></div><p id="fehler"></p>
<script nonce="${nonce}">${skript}</script>`;
	return htmlAntwort(seite(`Karte ${jahr}`, inhalt, kopf), {
		'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}' https://unpkg.com; style-src 'unsafe-inline' https://unpkg.com; img-src https://tile.openstreetmap.org data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
		// Die OSM-Kachelserver verlangen einen Referer; übertragen wird nur die Adresse des Workers.
		'Referrer-Policy': 'strict-origin'
	});
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		if (request.method !== 'GET' && request.method !== 'HEAD')
			return antwort(405, 'Nur Lesen erlaubt.');
		if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) {
			return antwort(
				503,
				'Noch nicht eingerichtet: Cloudflare Access fehlt (ACCESS_TEAM_DOMAIN, ACCESS_AUD).'
			);
		}
		const token = request.headers.get('Cf-Access-Jwt-Assertion');
		let email: string | undefined;
		try {
			email = token ? await pruefeToken(token, env.ACCESS_TEAM_DOMAIN, env.ACCESS_AUD) : undefined;
		} catch {
			// Schlüsseldienst von Access nicht erreichbar: lieber nichts ausliefern.
			return antwort(503, 'Login kann gerade nicht geprüft werden. Bitte später erneut versuchen.');
		}
		if (email === undefined) return antwort(403, 'Kein gültiger Login.');
		const quelle = speicher(env);
		if (!quelle) {
			return antwort(503, 'Noch nicht eingerichtet: weder R2-Bucket noch GitHub-App konfiguriert.');
		}

		let pfad: string;
		try {
			pfad = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '');
		} catch {
			return antwort(400, 'Ungültige Adresse.');
		}
		const karte = /^_\/karte\/(.+)\/(\d{4})$/.exec(pfad);
		if (karte) return kartenseite(karte[1], karte[2]);
		const jahr = /^_\/jahr\/(.+)\/(\d{4})$/.exec(pfad);
		if (pfad.startsWith('_/') && !jahr) return antwort(404, 'Nicht gefunden.');
		let objekt: R2ObjektInhalt | null;
		try {
			if (jahr) return await jahresseite(quelle, jahr[1], jahr[2]);
			if (pfad === '' || pfad.endsWith('/')) return await uebersicht(quelle, pfad, email);
			objekt = await quelle.get(pfad);
		} catch (e) {
			console.error((e as Error).message);
			// Nur angemeldete Personen sehen den Grund; er enthält keine Geheimnisse.
			return antwort(
				502,
				`Die Listen sind gerade nicht abrufbar. Bitte später erneut versuchen.\n\nGrund: ${(e as Error).message}`
			);
		}
		if (!objekt) return antwort(404, 'Nicht gefunden.');
		const dateiname = pfad.split('/').at(-1) ?? 'datei';
		return new Response(request.method === 'HEAD' ? null : objekt.body, {
			headers: {
				...SICHERHEIT,
				'Content-Type': objekt.httpMetadata?.contentType ?? 'application/octet-stream',
				'Content-Disposition':
					objekt.httpMetadata?.contentDisposition ??
					`attachment; filename*=UTF-8''${encodeURIComponent(dateiname)}`,
				'Content-Length': String(objekt.size),
				ETag: objekt.httpEtag
			}
		});
	}
};
