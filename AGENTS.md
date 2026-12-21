# AGENTS.md

ortskundig erzeugt eine Firmenliste eines Ortes aus OpenStreetMap, angereichert mit Kontaktdaten aus dem Impressum, abgeglichen mit dem Vorjahr. Es läuft als GitHub Action (`action.yml`, composite) im privaten Repo eines Vereins und reicht die Liste als Pull Request ein. Nutzerinnen und Nutzer sind Vereine ohne Programmierkenntnisse: README und Fehlermeldungen auf Deutsch und verständlich halten.

## Stack

- Node.js 26 führt die TypeScript-Dateien direkt aus (Type Stripping), es gibt keinen Build-Schritt. Deshalb nur löschbare TS-Syntax: keine `enum`, keine `namespace`, keine Parameter-Properties; relative Imports immer mit `.ts`-Endung (`erasableSyntaxOnly` prüft das). Die Action ruft `node $GITHUB_ACTION_PATH/src/cli.ts` auf – nie Code nach `node_modules` verschieben, dort strippt Node keine Typen.
- Die Oberfläche des Workers (`worker/app/`) ist die Ausnahme: Vite baut sie (JSX, `@/`-Alias, eigene tsconfig), die Action `worker` baut sie beim Deploy. Nichts davon in `src/` importieren.
- pnpm 12, Vitest, ESLint (`typescript-eslint` strict), Prettier (Tabs, einfache Anführungszeichen).
- Laufzeit-Abhängigkeiten klein halten: `node-html-parser`, `csv-parse`/`csv-stringify`, `write-excel-file`. HTTP über `fetch`. Externe Programme nur `osmium` und, mit `overture`, `duckdb` (beide installiert die Action).

## Befehle

```sh
pnpm install
pnpm ortskundig --verzeichnis beispiel --ohne-impressum   # braucht osmium-tool und Netz
pnpm ortskundig --input-json a.json --verzeichnis x       # Overpass-Antwort aus Datei (offline)
pnpm app:dev                                              # Oberfläche des Workers mit Beispieldaten
pnpm lint && pnpm typecheck && pnpm test
```

## Struktur

```
action.yml           Composite Action: Node, osmium, Liste, Pull Request
hochladen/action.yml Zweite Action: Liste nach R2/S3 hochladen, Link im PR, Prüfung auf Zugriffsschutz
worker/index.ts      Worker: Access-JWT prüfen (RS256, iss, aud, exp), ohne Konfiguration 503; dann /_/api/…, Dateien, Oberfläche
worker/api-typen.ts  JSON-Typen von /_/api/… – gemeinsam für Worker und Oberfläche
worker/app/          Oberfläche: Vite, React, Tailwind, shadcn/ui (components/ui), react-leaflet; pnpm app:dev / app:build
worker/app/vorschau.ts Lokale Vorschau: daten() mit Dateien von der Platte (worker/app/beispiel = erfundene Daten)
worker/github.ts     Quelle GitHub: App-JWT → Installations-Token (nur Lesen, nur dieses Repo), nur data/<jahr>/
worker/action.yml    Dritte Action: Worker per wrangler deployen (workers.dev, Vorschau-Adressen aus)
src/cli.ts           Ablauf, Argumente, Bericht; Geofabrik → Rückfall Overpass
src/geofabrik.ts     Auszug laden (MD5), Gebiet aus Grenzen, osmium extract/tags-filter/export
src/overpass.ts      Gebiet und Abfrage für Overpass, Server-Fallback, remark-Prüfung
src/firmen.ts        OSM → Firmen, Dubletten, Adressen, ergaenzungen.csv, Sortierung
src/luecken.ts       Hinweis im Bericht: Straßen mit Gewerbegebäuden ohne bekannte Firma
src/overture.ts      Vorschläge aus Overture Maps (DuckDB): Abgleich, Adressprüfung, vorschlaege.csv
src/impressum.ts     Impressum finden, Kontakt extrahieren, Zeitbudget, kontakt_quelle
src/robots.ts        robots.txt (einmal pro Host)
src/agent.ts         User-Agent (Projekt-URL + kontakt aus der Config)
src/config.ts        Config laden und prüfen – muss zu ortskundig.schema.json passen (Test prüft das)
src/ausgabe.ts       CSV (BOM, Semikolon, Formelschutz), Excel, Vorjahresvergleich
src/typen.ts         Spalten (FELDER) und Typen
scripts/release.ts   Version anheben, CHANGELOG fortschreiben, Release-Notizen
beispiel/            Beispiel-Config (Bremerhaven) für den E2E-Workflow
```

## Regeln

- Spalten in `FELDER` nur ergänzen, nie umbenennen oder entfernen: Nutzer haben alte Listen in `data/`, der Vorjahresvergleich liest sie.
- Neue Config-Optionen in `src/typen.ts`, `src/config.ts` **und** `ortskundig.schema.json` aufnehmen und in der README erklären.
- Inputs und Outputs von `action.yml` sind öffentliche Schnittstelle: Umbenennen ist ein Breaking Change (neue Major-Version).
- Server schonen: Geofabrik vor Overpass; Overpass eine Abfrage pro Lauf; Websites mit robots.txt, höchstens 8 parallel, Timeout 15 s, Budget 12 min (Impressen und Vorschläge zusammen). Unvollständige Overpass-Antworten (`remark`) nie als Liste durchgehen lassen.
- Nur öffentliche Firmenangaben verarbeiten (OSM, Impressum, Overture Maps). Overture nur für Name, Anschrift, Branche und Website und nur als Vorschlag in `vorschlaege.csv`, nie direkt in der Liste. Keine weiteren Quellen für Personen: Kontaktdaten nur aus OSM und Impressum.
- Listen enthalten Kontaktpersonen: `hochladen` darf nie dazu führen, dass sie ohne Login abrufbar sind. Die Prüfung auf HTTP 200 ohne Login nicht abschwächen. Der Worker bleibt fail-closed: ohne gültiges Access-Token kein Inhalt, ohne Konfiguration 503; JWT-Prüfung nie lockern, Vorschau-Adressen bleiben aus. Die Oberfläche läuft als Assets nur über den Worker (`run_worker_first: true`) – nie Assets ohne Login ausliefern; im Browser keine Kontaktdaten aus Dateien als HTML einsetzen (React-Text, kein `dangerouslySetInnerHTML`). Die Quelle GitHub liefert nur Dateien aus `data/<jahr>/` mit bekannten Endungen aus, nie andere Repo-Dateien; der App-Schlüssel ist nur Worker-Secret.
- Releases als SemVer-Tags (`v1.0.1` …); Nutzer binden Tags ein und bekommen Dependabot-PRs. Jede nutzerrelevante Änderung bekommt einen Eintrag unter „Unveröffentlicht“ in `CHANGELOG.md`. Version nur über den Workflow „Release vorbereiten“ anheben (package.json, CHANGELOG, README); „Release“ legt nach dem Merge Tag und Release an. `VERSION` in `src/agent.ts` liest package.json.
- Commits nach Conventional Commits; `master` ändert sich nur per Pull Request (Squash).
