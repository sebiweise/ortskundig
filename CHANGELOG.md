# Changelog

Änderungen, die Nutzerinnen und Nutzer von ortskundig betreffen. Neue Einträge kommen unter
„Unveröffentlicht“; der Workflow „Release vorbereiten“ macht daraus die nächste Version.

## Unveröffentlicht

- **Anreden im Serienbrief:** Satzanfänge aus der Datenschutzerklärung („Eine Weitergabe …“) gelten nicht mehr als Kontaktperson. Die Angabe „CEO“ im Impressum wird erkannt.

## v1.13.0 – 2026-12-21

- **Neu: Bezirke nur auf der Karte.** Mit `"firmen_nach_bezirk": false` bleiben die Bezirke auf der Karte sichtbar, Firmen werden ihnen aber nicht zugeordnet. Gedacht für Vereine, deren Bezirke nur für Privathaushalte gelten.
- **Anreden im Serienbrief:** Überschriften wie „Häufige Fragen“ gelten nicht mehr als Kontaktperson. Vorangestellte Wörter wie „Geschäftsführer“ und angehängte Straßen werden entfernt.

## v1.12.0 – 2026-12-21

- **Neu: Vorschläge aus Overture Maps.** Mit `"overture": true` in der Config sucht ortskundig Firmen, die in OpenStreetMap fehlen, prüft ihre Adresse auf der Website und schreibt sie nach `vorschlaege.csv`. Der Bericht nennt die Anzahl je Straße. In die Liste kommen sie erst, wenn ihr sie in `ergaenzungen.csv` übernehmt.
- **Ergänzungen:** Firmen aus `ergaenzungen.csv` ohne Koordinaten bekommen die Position ihrer Adresse. Sie stehen damit auf der Karte und werden mit Bezirkskarte einem Bezirk zugeordnet.

## v1.11.0 – 2026-12-21

- **Bericht:** Neuer Abschnitt „Mögliche Lücken“: nennt Straßen, an denen in OpenStreetMap mehrere Gewerbegebäude ohne Firmennamen stehen, mit Hausnummern und Link zur Karte. Dort fehlen vermutlich Betriebe in der Liste. Nur mit Geofabrik als Quelle.

## v1.10.0 – 2026-12-21

- **worker:** Darstellung wählbar: hell, dunkel oder wie das System (Standard), gemerkt im Browser. Statt „Angemeldet als …“ zeigt der Kopf jeder Seite einen Avatar mit E-Mail-Adresse und „Abmelden“ (beendet die Cloudflare-Access-Sitzung). Die Startseite zeigt keine Zahlen je Bezirk mehr.

## v1.9.0 – 2026-12-20

- **Bericht:** Prüft die Bezirkskarte gegen die Straßen aus OpenStreetMap: Er warnt, wenn die Linien deutlich neben den Straßen ihrer Bezirke liegen (z. B. verschoben aus einer PDF übernommen), und nennt Straßennamen aus `bezirke`, die es im Gebiet nicht gibt – mit der wahrscheinlich gemeinten Schreibweise. Nur mit Geofabrik als Quelle.
- **worker:** Neue Oberfläche mit React und shadcn/ui: übersichtlichere Startseite mit Kennzahlen je Jahr, Jahresseite mit Bericht und eine Karte mit Legende, Ebenen und Firmen-Popups. Adressen und Downloads bleiben gleich. Die Action `worker` baut die Oberfläche beim Deploy mit – „Worker einrichten“ nach dem Update einmal neu starten.

## v1.8.1 – 2026-12-20

- **Action:** pusht den PR-Branch mit dem Input `token` statt mit dem Token von `actions/checkout`. Mit dem Token einer GitHub-App laufen die Prüfungen im Pull Request dann ohne Freigabe; README erklärt die Einrichtung.

## v1.8.0 – 2026-12-20

- **worker:** Der Footer jeder Seite zeigt die ortskundig-Version, verlinkt auf die Release-Notizen.
- **worker:** Karte mit Bezirksflächen lädt wieder – vorher brach sie mit „Kartendaten nicht ladbar (Cannot read properties of undefined (reading 'min'))“ ab.

## v1.7.2 – 2026-12-20

- **worker:** Ist die Quelle nicht erreichbar, nennt die Fehlerseite (nur nach Login) den Grund – z. B. App nicht installiert, Schlüssel ungültig, fehlende Berechtigung.

## v1.7.1 – 2026-12-20

- **Bericht:** Hat die Bezirkskarte Flächen, meldet der Bericht keine „Straßen ohne Bezirk“ mehr – die Flächen stecken das Gebiet ab, was außerhalb liegt, gehört nicht dazu.
- **worker:** Jahresseite unter `/_/jahr/<liste>/<jahr>` zeigt `bericht.md` direkt im Browser, mit Excel, Serienbrief und Karte als Übersicht des Jahres. Der Bericht lässt sich weiterhin herunterladen; die Karte verlinkt zurück auf die Jahresseite.

## v1.7.0 – 2026-12-20

- **Karte im Worker:** zeigt die Sammelbezirke (Flächen, Linien, Namen), graut alles außerhalb aus und färbt Firmen wahlweise nach Bezirk oder Priorität. Dafür legt ortskundig `bezirke.geojson` in jeden Jahresordner, `hochladen` lädt sie mit hoch.

## v1.6.0 – 2026-12-20

- **Bezirkskarte:** Flächen gelten jetzt unabhängig von der Straßenliste – alles, was darin liegt, gehört zum Bezirk (z. B. Gewerbegebiete). Linien an gelisteten Straßen gehen vor.

## v1.5.0 – 2026-12-20

- **Bezirkskarte:** Neue Optionen `bezirke_karte` (GeoJSON mit Bezirkslinien oder -flächen) und `bezirke_abstand`. Geteilte und nur abschnittsweise besammelte Straßen werden nach Lage zugeordnet; mit Karte darf eine Straße in mehreren Bezirken stehen.

## v1.4.0 – 2026-12-20

- **worker:** Listen direkt aus dem Repo statt aus R2 – über eine GitHub-App mit „Contents: Read-only“ (Inputs `github-app-id`, `github-app-schluessel`, `github-repo`, `github-ref`, `verzeichnis`). Ausgeliefert wird nur `data/<jahr>/`. `bucket` ist jetzt optional. Fällt die Quelle aus, antwortet der Worker mit 502.

## v1.3.0 – 2026-12-20

- **Geofabrik:** Download wird bei Verbindungsabbruch, Zeitüberschreitung oder falscher Prüfsumme zweimal wiederholt, bevor auf Overpass ausgewichen wird; Fehlermeldungen nennen die Ursache.
- **Serienbrief:** `serienbrief.csv` für den Seriendruck in Word mit neutraler Anrede, Dankessatz für Spender und optionaler Spalte `briefanrede` in `ergaenzungen.csv`.
- **Telefonnummern** einheitlich (`+49 2173 123456`).
- **worker:** Startseite nach Jahren gruppiert mit Erstellungsdatum und Kennzahlen (`lauf.json`), Karte der Firmen (`karte.geojson`, ohne Kontaktdaten).
- **hochladen:** lädt zusätzlich `serienbrief.csv`, `karte.geojson` und `lauf.json` hoch.
- README: Aufbewahrung alter Listen (R2-Lifecycle-Regel).
- **Sammelbezirke:** Neue Option `bezirke` in `ortskundig.json` (Straßen, optional mit Hausnummernbereich). Ein Excel-Blatt je Bezirk in Laufreihenfolge, neue Spalte `bezirk`, Bericht mit Straßen ohne Bezirk.
- **Rücklauf:** Spalten `gespendet_<jahr>` in `ergaenzungen.csv`. Treue Spender (Spende in den beiden Vorjahren) bekommen Priorität A, neue Spalte `gespendet_zuletzt`, Bericht mit Spendern, Quote und Summe je Jahr.

## v1.2.1 – 2026-12-20

- **hochladen:** Der Link-Kommentar kommt nur noch nach einem Merge in den PR. Bei einem Start von Hand stehen die Links nur in der Zusammenfassung des Laufs.
- **worker:** Kaputte Adressen ergeben 400 statt eines Absturzes; ist der Schlüsseldienst von Access nicht erreichbar, liefert der Worker nichts aus (503). Erneutes Laden der Schlüssel bei unbekannter Schlüssel-ID höchstens einmal pro Minute.
- **worker:** wrangler-Version kommt aus `package.json` und wird von Dependabot aktuell gehalten.
- Dependabot hält jetzt auch die Actions in `hochladen/` und `worker/` aktuell.
- Releases entstehen über die Workflows „Release vorbereiten“ und „Release“; Version nur noch in `package.json`.

## v1.2.0 – 2026-12-20

- Neue Action `sebiweise/ortskundig/worker`: Listen ohne eigene Domain hinter Cloudflare Access teilen (Worker auf workers.dev, prüft das Access-Token selbst).

## v1.1.0 – 2026-12-20

- Neue Action `sebiweise/ortskundig/hochladen`: Liste nach Cloudflare R2 (oder S3) hochladen, Link im gemergten PR, Abbruch, wenn die Liste ohne Login abrufbar ist.

## v1.0.1 – 2026-12-20

- Geofabrik liefert nur noch dieselben Kategorien wie Overpass (vorher landeten u. a. Schutzhütten, Schulen und Parkplätze in der Liste).

## v1.0.0 – 2026-12-20

- Erste Version: Firmenliste aus OpenStreetMap (Geofabrik, Rückfall Overpass) mit Impressum-Kontakten, Vorjahresvergleich, `ergaenzungen.csv` und Pull Request.
