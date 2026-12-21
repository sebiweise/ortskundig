# ortskundig

[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=sebiweise_ortskundig&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=sebiweise_ortskundig)

Erzeugt eine **Liste aller Betriebe eines Ortes** aus OpenStreetMap: mit Adresse, Website,
E-Mail, Telefon und Kontaktperson aus dem Impressum, abgeglichen mit der Liste des Vorjahres.
Gedacht für Vereine, Feuerwehren, Schulfördervereine und alle, die einmal im Jahr die
Betriebe vor Ort anschreiben – etwa für eine Haussammlung oder Sponsorensuche.

Läuft als **GitHub Action** in eurem eigenen (privaten) Repo: Jedes Jahr kommt die neue Liste
als Pull Request mit Bericht („12 neu, 5 weggefallen“) und Excel-Datei.

## Was rauskommt

Pro Jahr ein Ordner `data/<jahr>/`:

| Datei                        | Inhalt                                                                        |
| ---------------------------- | ----------------------------------------------------------------------------- |
| `<titel> <jahr>.xlsx`        | Excel mit den Blättern **Alle**, **Neu**, **Weggefallen** und je Sammelbezirk |
| `firmen.csv`                 | Alle Firmen (Semikolon), Grundlage für den Vorjahresvergleich                 |
| `neu.csv`, `weggefallen.csv` | Unterschiede zum Vorjahr                                                      |
| `serienbrief.csv`            | Empfänger für den Seriendruck in Word (siehe unten)                           |
| `vorschlaege.csv`            | Mögliche Firmen, die in OSM fehlen (nur mit `overture`, siehe unten)          |
| `karte.geojson`              | Punkte für die Karte im Worker – ohne Kontaktdaten                            |
| `lauf.json`                  | Kennzahlen des Laufs für die Startseite des Workers                           |
| `bericht.md`                 | Zusammenfassung, steht auch im Pull Request                                   |

Spalten u. a.: `prioritaet`, `name`, `kette`, `kategorie`, Adresse, `bezirk`, `kontaktperson`,
`anrede_name`, `kontakt_quelle`, `email`, `telefon` (einheitlich als `+49 2173 123456`),
`website`, `impressum_status`, `notiz`, `gespendet_zuletzt`, `osm_link`.

### Serienbrief

`serienbrief.csv` enthält alle Firmen mit Postadresse und die Felder `firma`, `zu_haenden`,
`strasse`, `plz_ort`, `anrede`, `dank`, `email`, `bezirk`, `prioritaet`. In Word: **Sendungen →
Empfänger auswählen → Vorhandene Liste verwenden**, Datei wählen, Felder einfügen. Die Anrede ist
neutral („Guten Tag Anna Muster,“ bzw. „Sehr geehrte Damen und Herren,“), weil sich das Geschlecht
nicht sicher aus einem Namen ablesen lässt; eine eigene Anrede kommt über die Spalte
`briefanrede` in `ergaenzungen.csv`. `dank` enthält bei Spendern der letzten zwei Jahre einen
Dankessatz – im Brief einfach als Feld an passender Stelle einfügen.

## Einrichten

1. Neues **privates** Repo für euren Verein anlegen (privat, weil Notizen und Ansprechpartner dazukommen).
2. `ortskundig.json` anlegen:

   ```json
   {
   	"$schema": "https://raw.githubusercontent.com/sebiweise/ortskundig/master/ortskundig.schema.json",
   	"titel": "Firmenliste Haussammlung",
   	"stadt": "Langenfeld (Rheinland)",
   	"ort": "Langenfeld",
   	"plz_standard": "40764",
   	"geofabrik": "europe/germany/nordrhein-westfalen/duesseldorf-regbez",
   	"kontakt": "Förderverein XY, verein@example.org",
   	"amenity": ["restaurant", "cafe", "fast_food", "pharmacy", "doctors", "fuel", "bank"],
   	"tourism": ["hotel"],
   	"ausschluss_kategorien": ["office=government", "office=religion", "healthcare=hospital"]
   }
   ```

   - `stadt` genau wie in OpenStreetMap (auf [openstreetmap.org](https://www.openstreetmap.org) suchen).
   - `geofabrik`: der kleinste Auszug von [download.geofabrik.de](https://download.geofabrik.de), der euren Ort enthält – Pfad ohne `-latest.osm.pbf`.
   - Alle Optionen mit Erklärung: [`ortskundig.schema.json`](ortskundig.schema.json) (VS Code ergänzt sie dank `$schema` automatisch).

3. `.github/workflows/firmenliste.yml`:

   ```yaml
   name: Firmenliste
   on:
     schedule:
       - cron: '17 6 1 8 *' # jedes Jahr am 1. August
     workflow_dispatch:
   permissions:
     contents: write
     pull-requests: write
     actions: write
   jobs:
     liste:
       runs-on: ubuntu-latest
       timeout-minutes: 30
       steps:
         - uses: actions/checkout@v7
         - uses: sebiweise/ortskundig@v1.12.0
   ```

4. In den Repo-Einstellungen unter **Actions → General → Workflow permissions** „Allow GitHub
   Actions to create and approve pull requests“ einschalten.
5. Workflow einmal von Hand starten (**Actions → Firmenliste → Run workflow**).

Tipp: Mit einem Dependabot-Eintrag für `github-actions` bekommt ihr neue ortskundig-Versionen als PR.

### Optionen der Action

| Input                | Standard          | Bedeutung                                                                                |
| -------------------- | ----------------- | ---------------------------------------------------------------------------------------- |
| `verzeichnis`        | `.`               | Ordner mit `ortskundig.json`, `ergaenzungen.csv` und `data/`                             |
| `config`             | `ortskundig.json` | Name der Config-Datei                                                                    |
| `jahr`               | aktuelles Jahr    | Jahr der Liste                                                                           |
| `impressum`          | `true`            | `false` = keine Websites abrufen                                                         |
| `pull-request`       | `true`            | `false` = nur erzeugen (z. B. um die Dateien selbst weiterzuverarbeiten)                 |
| `overture`           | `false`           | `true` = fehlende Firmen aus Overture Maps vorschlagen (siehe unten)                     |
| `firmen_nach_bezirk` | `true`            | `false` = Bezirke nur auf der Karte zeigen, Firmen nicht zuordnen (siehe unten)          |
| `workflows-starten`  | –                 | z. B. `ci.yml security.yml`: für den PR-Branch starten (PRs von Actions lösen keine aus) |

Outputs: `jahr`, `verzeichnis` (Ordner der Liste), `pull-request` (URL).

### Prüfungen im Pull Request ohne Freigabe (GitHub-App)

Pull Requests, die mit dem Standard-Token des Workflows entstehen, starten keine Prüfungen
(oder nur nach Freigabe durch Maintainer). Abhilfe ist eine kleine eigene GitHub-App:

1. GitHub → **Settings → Developer settings → GitHub Apps → New GitHub App**: Webhook aus,
   **Repository permissions → Contents: Read and write, Pull requests: Read and write**,
   „Only on this account“. Danach **Client ID** notieren, einen **private key** erzeugen und die App
   unter **Install App** nur für das Daten-Repo installieren.
2. Im Daten-Repo: Variable `BOT_CLIENT_ID`, Secret `BOT_SCHLUESSEL` (Inhalt der `.pem`-Datei).
3. Im Workflow das Token erzeugen und übergeben, `workflows-starten` weglassen:

```yaml
- uses: actions/create-github-app-token@v3
  id: app
  with:
    client-id: ${{ vars.BOT_CLIENT_ID }}
    private-key: ${{ secrets.BOT_SCHLUESSEL }}
- uses: sebiweise/ortskundig@v1.12.0
  with:
    token: ${{ steps.app.outputs.token }}
```

Für den Worker eine eigene App mit nur Lesezugriff verwenden – der Schlüssel liegt dort bei Cloudflare.

## Liste teilen (Cloudflare R2, Login per E-Mail-Code)

Wer kein GitHub-Konto hat, bekommt die Liste über einen Link. Die zweite Action
`sebiweise/ortskundig/hochladen` lädt nach dem Merge die Excel-Datei in einen
[Cloudflare-R2](https://developers.cloudflare.com/r2/)-Bucket und schreibt die Links in den Pull Request:

- `…/<pfad>/aktuell.xlsx` – bleibt jedes Jahr gleich, einmal verteilen reicht
- `…/<pfad>/<jahr>/<titel> <jahr>.xlsx` – die Liste eines bestimmten Jahres

Die Liste enthält Kontaktpersonen. Sie gehört deshalb **hinter einen Login**: Mit
[Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/applications/) öffnen nur
freigegebene E-Mail-Adressen den Link, per Einmal-Code ohne Passwort. Die Action prüft nach jedem
Upload, ob die Datei ohne Login abrufbar ist, und **bricht dann mit Fehler ab**.

### Einmal einrichten (Cloudflare-Dashboard)

1. **R2 → Bucket anlegen**, z. B. `vereinslisten`. Öffentlicher Zugriff über `r2.dev` bleibt **aus**.
2. **Bucket → Settings → Custom Domains → Connect Domain**, z. B. `listen.example.org`
   (die Domain muss bei Cloudflare liegen).
3. **Zero Trust → Access → Applications → Add → Self-hosted**: Domain `listen.example.org`,
   Policy „Allow“ mit den E-Mail-Adressen (oder `@verein.de`) der Berechtigten.
   Login-Methode „One-time PIN“.
4. **R2 → Manage API tokens → Create**: „Object Read & Write“, nur für diesen Bucket.
   Notieren: Access Key ID, Secret Access Key, und die Konto-ID (rechts in der R2-Übersicht).
5. Im Repo unter **Settings → Secrets and variables → Actions**:
   - Secrets `R2_ZUGRIFFSSCHLUESSEL_ID` und `R2_GEHEIMER_ZUGRIFFSSCHLUESSEL`
   - Variablen `R2_KONTO_ID`, `R2_BUCKET` und `LISTEN_URL` (z. B. `https://listen.example.org`)

### Workflow

`.github/workflows/teilen.yml`:

```yaml
name: Liste teilen
on:
  push:
    branches: [main]
    paths: ['data/**']
  workflow_dispatch:
permissions:
  contents: read
  pull-requests: write
jobs:
  teilen:
    runs-on: ubuntu-latest
    if: vars.R2_BUCKET != ''
    steps:
      - uses: actions/checkout@v7
      - uses: sebiweise/ortskundig/hochladen@v1.12.0
        with:
          konto-id: ${{ vars.R2_KONTO_ID }}
          zugriffsschluessel-id: ${{ secrets.R2_ZUGRIFFSSCHLUESSEL_ID }}
          geheimer-zugriffsschluessel: ${{ secrets.R2_GEHEIMER_ZUGRIFFSSCHLUESSEL }}
          bucket: ${{ vars.R2_BUCKET }}
          url: ${{ vars.LISTEN_URL }}
```

| Input                    | Standard  | Bedeutung                                                 |
| ------------------------ | --------- | --------------------------------------------------------- |
| `verzeichnis`            | `.`       | Ordner mit `data/`                                        |
| `jahr`                   | neuestes  | Jahr der Liste                                            |
| `pfad`                   | Repo-Name | Ordner im Bucket (mehrere Vereine/Listen in einem Bucket) |
| `url`                    | –         | Adresse der Domain hinter Access; leer = nur hochladen    |
| `zugriffsschutz-pruefen` | `true`    | Abbruch, wenn die Liste ohne Login abrufbar ist           |
| `pr-kommentar`           | `true`    | Links als Kommentar in den gemergten PR                   |
| `endpunkt`               | R2        | anderer S3-kompatibler Speicher                           |

Outputs: `link` (aktuelle Liste), `link-jahr`.

## Liste teilen ohne eigene Domain (Worker auf workers.dev)

Liegt keine eigene Domain bei Cloudflare, liefert ein kleiner **Worker** die Listen aus – unter
einer kostenlosen Adresse wie `https://<name>.<konto>.workers.dev`, nur mit Login per
E-Mail-Code. Der Worker prüft das Login-Token von Cloudflare Access selbst (Signatur, Anwendung,
Ablauf) und liefert ohne Konfiguration gar nichts aus. Eingeloggt zeigt `/` eine Startseite mit
einer Karte je Jahr: Erstellungsdatum, Kennzahlen, Excel, Serienbrief, Bericht und eine **Karte**
der Firmen (OpenStreetMap; ohne Kontaktdaten). Mit Bezirkskarte zeigt sie auch die Sammelbezirke mit
Namen, färbt die Firmen nach Bezirk oder Priorität und graut alles außerhalb der Bezirke aus.
Ein Klick auf das Jahr öffnet die **Jahresseite**: der Bericht direkt im Browser, dazu alle
Dateien zum Herunterladen – auch `bericht.md` selbst.

Woher der Worker die Listen nimmt:

- **Direkt aus dem Repo (empfohlen):** über eine eigene GitHub-App, die nur euer Daten-Repo lesen
  darf. Kein Bucket, kein Upload-Workflow, die Liste ist direkt nach dem Merge da. Ausgeliefert
  werden nur Dateien aus `data/<jahr>/` – nie `ergaenzungen.csv` oder die Config.
- **Aus einem R2-Bucket:** wie unter „Liste teilen“ oben hochgeladen.

### Einmal einrichten

1. **Cloudflare → My Profile → API Tokens → Create Token → „Edit Cloudflare Workers“**.
   Im Repo als Secret `CLOUDFLARE_API_TOKEN`, die Konto-ID als Variable `R2_KONTO_ID`.
2. **GitHub-App anlegen:** GitHub → **Settings → Developer settings → GitHub Apps → New GitHub App**
   - Name frei wählbar (muss auf GitHub eindeutig sein), Homepage-URL z. B. euer Repo
   - **Webhook → Active** ausschalten
   - **Repository permissions → Contents: Read-only** (sonst nichts)
   - „Only on this account“ → **Create GitHub App**
   - **App ID** notieren, unten **Generate a private key** (lädt eine `.pem`-Datei)
   - Links **Install App** → euer Konto → **Only select repositories** → nur das Daten-Repo
3. Im Daten-Repo: Variable `LISTEN_APP_ID` (App ID) und Secret `LISTEN_APP_SCHLUESSEL` (Inhalt der
   `.pem`-Datei), z. B. `gh variable set LISTEN_APP_ID --body 123456` und
   `gh secret set LISTEN_APP_SCHLUESSEL < schluessel.pem`. Danach die `.pem`-Datei löschen.
4. Workflow **„Worker einrichten“** (unten) starten. Die Adresse steht in der Zusammenfassung des Laufs.
5. **Workers & Pages → Worker → Settings → Domains & Routes → workers.dev → „Enable Cloudflare Access“**,
   dann „Manage Cloudflare Access“: E-Mail-Adressen eintragen, Login „One-time PIN“.
   Notieren: **Application Audience (AUD) Tag** der Anwendung und die **Team-Domain**
   (Zero Trust → Settings, z. B. `meinverein.cloudflareaccess.com`).
6. Variablen `ACCESS_AUD` und `ACCESS_TEAM_DOMAIN` setzen und „Worker einrichten“ noch einmal starten.

Mit R2 statt GitHub-App: Bucket wie unter „Liste teilen“ anlegen, statt `github-app-*` den Input
`bucket` setzen und die Liste mit `hochladen` hochladen (`url` = Worker-Adresse).

### Workflow

`.github/workflows/worker.yml`:

```yaml
name: Worker einrichten
on:
  workflow_dispatch:
permissions:
  contents: read
jobs:
  worker:
    runs-on: ubuntu-latest
    steps:
      - uses: sebiweise/ortskundig/worker@v1.12.0
        with:
          api-token: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          konto-id: ${{ vars.R2_KONTO_ID }}
          github-app-id: ${{ vars.LISTEN_APP_ID }}
          github-app-schluessel: ${{ secrets.LISTEN_APP_SCHLUESSEL }}
          access-team-domain: ${{ vars.ACCESS_TEAM_DOMAIN }}
          access-aud: ${{ vars.ACCESS_AUD }}
```

Die Adressen bleiben wie bei R2: `/<repo-name>/aktuell.xlsx` (immer die neueste Liste) und
`/<repo-name>/<jahr>/<datei>`. Nach einem ortskundig-Update „Worker einrichten“ neu starten – die
Action baut dabei auch die Oberfläche (dauert etwa eine Minute länger).

### Aufbewahrung

Alte Jahreslisten enthalten Kontaktpersonen. Im Bucket lassen sie sich automatisch löschen:
**R2 → Bucket → Settings → Object lifecycle rules → Add rule**, z. B. „Löschen nach 1095 Tagen“
(drei Jahre) für den Präfix eures Repo-Namens. `aktuell.xlsx` wird jedes Jahr neu hochgeladen und
bleibt deshalb. Im Repo bleibt die Historie in `data/` erhalten; wer dort alte Jahre löschen
möchte, entfernt den Ordner per Pull Request (der Vorjahresvergleich braucht nur das letzte Jahr).

## Gebiet

1. **`gebiet.geojson`** im Verzeichnis, falls vorhanden – z. B. euer Einsatz- oder Sammelgebiet,
   auf [geojson.io](https://geojson.io) gezeichnet (mehrere Flächen sind ok).
2. Sonst **`stadtteile`** (Namen wie in OSM), falls gesetzt.
3. Sonst die **ganze Stadt**.

## Datenquelle

Mit `geofabrik` in der Config lädt ortskundig den Geofabrik-Auszug (MD5-geprüft) und schneidet
ihn mit [osmium-tool](https://osmcode.org/osmium-tool/) zu. Das ist zuverlässig und belastet keine
gemeinsam genutzten Server. Ohne `geofabrik` – oder wenn der Download scheitert – fragt
ortskundig die öffentlichen [Overpass](https://wiki.openstreetmap.org/wiki/Overpass_API)-Server.
Die sind oft überlastet; bitte nach Möglichkeit Geofabrik nutzen.

## Vereinswissen: `ergaenzungen.csv`

Semikolon-getrennt, in Excel bearbeitbar. Kopfzeile:

```
osm_id;name;kategorie;strasse;hausnummer;plz;ort;website;telefon;email;kontaktperson;anrede_name;ansprechpartner;prioritaet;notiz;ausschliessen
```

- **Notizen und Priorität:** `osm_id` aus der Liste (z. B. `node/123456`) plus `prioritaet` (A/B/C), `ansprechpartner`, `notiz` …
- **Ausblenden:** `osm_id` + `ausschliessen` = `ja`.
- **Fehlt in OSM:** Zeile ohne `osm_id`, mit `name`, `strasse`, `hausnummer` …

Wo etwas fehlen könnte, sagt der Bericht unter „Mögliche Lücken“: Er listet Straßen, an denen in
OpenStreetMap mindestens drei Gewerbegebäude ohne Firmennamen stehen, mit Link zur Karte – als
Checkliste zum Abgehen (nur mit Geofabrik als Quelle).

Ändert sich in OSM eine `osm_id`, findet ortskundig die Firma über Name und Adresse wieder.
Zeilen ohne Treffer stehen im Bericht unter „Ergänzungen ohne Treffer“. Besser noch:
fehlende Firmen direkt in OpenStreetMap eintragen – davon haben alle etwas.

Optionale Zusatzspalten (einfach hinten an die Kopfzeile anhängen):

- **`bezirk`:** Sammelbezirk für genau diese Firma, z. B. wenn sie keine Straße hat.
- **`gespendet_2025`, `gespendet_2026` …:** Rücklauf je Jahr. `ja`, `x` oder ein Betrag
  (`50`, `20,00 €`) heißt gespendet; leer, `nein`, `0` oder `-` heißt nicht. Wer in den
  beiden Vorjahren gespendet hat, bekommt Priorität **A** (außer ihr habt selbst eine gesetzt),
  die Spalte `gespendet_zuletzt` nennt das letzte Spendenjahr, und der Bericht zeigt Spender,
  Quote und Summe je Jahr.

## Sammelbezirke

Sammelt ihr in Gruppen, bekommt jede Gruppe ihr eigenes Blatt in der Excel-Datei, sortiert nach
Straße und Hausnummer – in der Reihenfolge, in der man geht. Straßen, die durch zwei Bezirke
laufen, mit Hausnummernbereich angeben:

```json
"bezirke": {
  "Richrath": ["Kaiserstraße", "Hauptstraße 1-99"],
  "Wiescheid": ["Hauptstraße 100-400", "Wiescheider Straße"]
}
```

Schreibweisen wie „Hauptstr.“ und „Hauptstraße“ gelten als gleich. Firmen ohne Bezirk landen im
Blatt „Ohne Bezirk“; der Bericht listet ihre Straßen, damit ihr die Config ergänzen könnt.

### Bezirkskarte (für geteilte und lange Straßen)

Läuft eine Straße durch mehrere Bezirke oder wird nur ein Abschnitt besammelt, reicht die
Straßenliste nicht. Dann zusätzlich eine **Bezirkskarte** anlegen: eine GeoJSON-Datei, in der jeder
Bezirk als Linien entlang seiner Straßen (oder als Fläche) eingezeichnet ist, mit der Eigenschaft
`bezirk` – z. B. auf [geojson.io](https://geojson.io) gezeichnet.

```json
"bezirke_karte": "bezirke.geojson",
"bezirke_abstand": 60,
"bezirke": {
  "Nord": ["Hauptstraße", "Kirchweg"],
  "Süd": ["Hauptstraße", "Feldstraße"]
}
```

Eine Firma kommt dann in den nächstgelegenen Bezirk, den die Straßenliste für ihre Straße nennt –
wenn sie höchstens `bezirke_abstand` Meter (Standard 60) von dessen Linie entfernt ist. Eine Straße
darf mit Karte in mehreren Bezirken stehen. Ohne Straßenliste entscheidet allein die Karte. **Flächen** gelten unabhängig von der Straßenliste: Alles, was darin liegt, gehört zum Bezirk – praktisch für Gewerbegebiete. Liegt eine Firma zugleich an einer passenden Linie, zählt die Linie. Firmen
an Straßen, die nahe einer Bezirkslinie liegen, aber in keiner Liste stehen, nennt der Bericht.

Der Bericht prüft die Bezirke außerdem gegen die Straßen aus OpenStreetMap (nur mit Geofabrik als
Quelle):

- **Lage der Linien:** Liegen die Linien im Schnitt mehr als 15 m neben den Straßen ihrer Liste,
  warnt er und nennt die betroffenen Bezirke. Das passiert vor allem, wenn eine Karte aus einer
  PDF oder einem Bild übertragen wurde und dabei verschoben oder falsch skaliert ist.
- **Straßennamen:** Namen aus `bezirke`, die es im Gebiet nicht gibt, listet er mit der
  wahrscheinlich gemeinten Schreibweise auf, z. B. „A.-Stader-Straße“ → „August-Stader-Straße“.

### Bezirke nur für Privathaushalte

Sammeln eure Bezirke nur bei Privathaushalten und schreibt ihr Firmen zentral an? Dann

```json
"firmen_nach_bezirk": false
```

setzen. Die Bezirke bleiben auf der Karte sichtbar, aber Firmen bekommen keinen Bezirk: keine Blätter
je Bezirk in der Excel-Datei und keine Bezirkszahlen im Bericht. Für den Versand gibt es
`serienbrief.csv`.

## Fehlende Firmen: Vorschläge aus Overture Maps

Gerade in Gewerbegebieten sind viele Firmen nicht in OpenStreetMap eingetragen. Mit

```json
"overture": true
```

sucht ortskundig sie in [Overture Maps](https://overturemaps.org), einem offenen Datensatz mit
Firmenstandorten, und schreibt sie nach `data/<jahr>/vorschlaege.csv`. Das geht nur zusammen mit
`geofabrik`. Die Daten können veraltet sein, deshalb kommt **nichts davon von selbst in die Liste**:

1. ortskundig lässt weg, was schon in der Liste oder in OSM steht, geschlossen ist oder kein Betrieb
   ist (Ämter, Schulen, Kirchen, Vereine).
2. Es sucht die Adresse auf der Website der Firma. Das Ergebnis steht in der Spalte `pruefung`;
   „Adresse bestätigt“ steht oben. Die anderen sind nicht unbedingt falsch: Viele Websites sind nicht
   erreichbar oder nennen nur den Hauptsitz.
3. **Übernehmen:** Zeile nach `ergaenzungen.csv` kopieren. Die ersten 16 Spalten sind dieselben, der
   Rest darf mit. Beim nächsten Lauf steht die Firma in der Liste, mit Kontakt aus dem Impressum.
4. **Ablehnen:** Zeile genauso kopieren und bei `ausschliessen` „ja“ eintragen. Dann taucht sie nicht
   wieder auf.

Für alle Websites zusammen gilt das Zeitbudget von 12 Minuten: erst eure Firmen, dann die Vorschläge
an Straßen mit Lücken. Was nicht mehr hineinpasst, ist mit „nicht geprüft“ markiert.

Daten: © [Overture Maps Foundation](https://docs.overturemaps.org/attribution/), CDLA-Permissive-2.0.

## Datenqualität

- Dieselbe Firma als Gebäude und Punkt (≤ 50 m, gleicher Name) wird zusammengeführt.
- Fehlende Adressen kommen von der nächsten Hausadresse (≤ 40 m), fehlende PLZ aus derselben Straße.
- Ketten (`brand` in OSM) stehen am Ende; ihr Impressum-Kontakt ist als `Impressum (Zentrale)` markiert.
- **Zum Arbeiten die Excel-Datei nehmen:** In der CSV steht vor `+ = - @` ein Hochkomma (Schutz vor Formeln in Excel).

## Impressum und Datenschutz

ortskundig liest nur öffentliche Firmenangaben: OSM-Daten und das Impressum, das Firmen nach
§ 5 DDG veröffentlichen müssen. Es beachtet `robots.txt`, fragt höchstens 8 Websites gleichzeitig
und hört nach 12 Minuten auf.

**Verantwortlich für die Verarbeitung seid ihr** als Verein, der die Liste erstellt und nutzt.
Kontaktpersonen sind personenbezogene Daten: Nutzt sie nur für euren Zweck, haltet das Repo privat
und löscht, was ihr nicht mehr braucht. Für ungefragte Werbe-E-Mails gilt § 7 UWG – ein Brief ist
meist die sicherere Wahl. Das ist keine Rechtsberatung.

Mit `"impressum": false` in der Config ruft ortskundig keine Websites ab.

## Lokal ausführen

Node.js 26, pnpm 12 und osmium-tool:

```sh
pnpm install
pnpm ortskundig --verzeichnis ../mein-verein               # wie in der Action
pnpm ortskundig --verzeichnis beispiel --ohne-impressum    # Beispiel: Bremerhaven
pnpm ortskundig --quelle overpass                          # Overpass statt Geofabrik
pnpm lint && pnpm typecheck && pnpm test
```

Oberfläche des Workers (React, Tailwind, shadcn/ui in `worker/app/`) mit Live-Vorschau unter
http://localhost:5173 – mit erfundenen Beispieldaten oder einem echten Daten-Repo:

```sh
pnpm app:dev                                       # Beispieldaten aus worker/app/beispiel
ORTSKUNDIG_DATEN=../mein-verein pnpm app:dev       # data/<jahr>/ eines Vereins-Repos
```

## Lizenz

Code: [MIT](LICENSE). Daten: © OpenStreetMap-Mitwirkende, [ODbL](https://www.openstreetmap.org/copyright) –
wer die Listen weitergibt, nennt bitte die Quelle.
