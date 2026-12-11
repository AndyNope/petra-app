# Petra — Vorfeld Taxi Disposition ZRH

Internes Dispositions-Tool fuer Vorfeld-Taxis am Flughafen Zuerich.

## Projektstruktur

```
petra-app/
  backend/          PHP REST API (fuer Plesk / Apache)
    api/            Endpunkt-Dateien
    config/         Datenbank + Algorithmus + Standkoordinaten (erzeugt)
    middleware/     Hilfsfunktionen
    .htaccess       URL-Rewriting
    index.php       Router
  frontend/         React + Vite + Tailwind
    public/
      map.svg       Georeferenzierte Flughafenkarte (erzeugt)
    src/
      pages/        EmployeePage, TaxiPage, DispatchPage, SelectRole
      components/   Karte (map/) und wiederverwendbare UI-Komponenten
      data/         Standkatalog + Kartenprojektion (erzeugt)
      hooks/        usePolling, useTaxiGps, useOrderAlert
      utils/        API-Client, Konstanten, Geo-Funktionen
  tools/
    build_airport_map.py   Karten-Generator (OpenStreetMap → map.svg)
  docker/
    docker-compose.yml
    init.sql        Datenbankschema
    php.ini
```

## Lokal starten (Docker)

```bash
cd petra-app/docker
docker compose up --build
```

- Frontend: http://localhost:3000
- Backend API: http://localhost:8082/api
- MariaDB: localhost:3309

## Auf Plesk deployen

### Datenbank

1. In Plesk eine neue MariaDB-Datenbank erstellen (z. B. `petra`).
2. Das Schema aus `docker/init.sql` importieren (phpMyAdmin oder CLI).
3. Für eine bereits bestehende Installation vor dem Deploy einmal
   `backend/migrations/2026-12-09_identity_capacity_trip-status.sql` ausführen.
4. Für bestehende Installationen vor dem Deploy zusätzlich einmal
   `backend/migrations/2026-12-10_vehicle_number.sql` ausführen.
5. Vor dem Deploy der Fahrzeugkennung `backend/migrations/2026-12-10_vehicle_identity_route.sql`
   einmal ausführen. Zuerst ein Backup erstellen und doppelte Fahrzeugnummern prüfen:

   ```sql
   SELECT vehicle_number, COUNT(*) FROM taxis
   WHERE vehicle_number IS NOT NULL GROUP BY vehicle_number HAVING COUNT(*) > 1;
   ```

   Doppelte Nummern vor der Migration klären. Die Migration ändert zwei Tabellen und
   ist nicht wiederholbar; nach einem Fehler den tatsächlichen Tabellenstand prüfen.
6. Vor dem Deploy der Fahrerzuordnung ein Backup erstellen und
   `backend/migrations/2026-12-10_trip_driver_snapshot.sql` einmal ausführen.
   Fahrer werden für aktive Aufträge übernommen; bei älteren abgeschlossenen
   Fahrten ist der damalige Fahrer nicht mehr zuverlässig rekonstruierbar.
   Neue Installationen benötigen nur das aktuelle `docker/init.sql`.

### Backend

1. Den Inhalt von `backend/` in das Webroot-Verzeichnis der Domain laden (z. B. `httpdocs/`).
2. In Plesk sicherstellen, dass `mod_rewrite` aktiv ist.
3. Umgebungsvariablen in `.htaccess` oder einer PHP-Config setzen:
   ```
   SetEnv DB_HOST localhost
   SetEnv DB_NAME petra
   SetEnv DB_USER petra_user
   SetEnv DB_PASS geheimesPasswort
   ```

### Frontend

```bash
cd frontend
npm install
VITE_API_URL=https://ihre-domain.ch/api npm run build
```

Den Inhalt von `frontend/dist/` in eine Subdomain (z. B. `app.ihre-domain.ch/`) laden
oder im gleichen Webroot unter einem Unterordner.

### Automatisches GitHub-Deployment

Der Workflow `.github/workflows/deploy.yml` baut Frontend und API und deployed
`frontend/dist/` bei jedem Push auf `main`. Er kann auch manuell über den
GitHub-Actions-Tab gestartet werden. Lege dafür folgende **Repository Actions
Secrets** an:

| Secret | Wert |
|---|---|
| `FTP_SERVER` | FTP-Hostname ohne `ftp://` oder `ftps://` |
| `FTP_SERVER_DIR` | Ziel-Webroot des FTP-Benutzers, z. B. `httpdocs/` |
| `FTP_USERNAME` | FTP-Benutzername |
| `FTP_PASSWORD` | FTP-Passwort |

Der Workflow verwendet verschlüsseltes FTPS mit Zertifikatsprüfung (Port 21).
Die `FTP_SERVER_DIR`-Angabe wird automatisch mit einem abschließenden `/`
normalisiert. Die Datenbank-Zugangsdaten müssen separat in Plesk als PHP-
Umgebungsvariablen (`DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASS`) gesetzt sein.
Umgebungsdateien werden vom FTP-Sync ausgeschlossen.

## API-Uebersicht

| Methode | Pfad                        | Beschreibung                        |
|---------|-----------------------------|-------------------------------------|
| GET     | /api/taxis                  | Alle aktiven Taxis                  |
| GET     | /api/taxis/stands           | Gelernte Standkoordinaten           |
| POST    | /api/taxis                  | Taxi anmelden / reaktivieren        |
| PATCH   | /api/taxis/{id}/position    | Standort aktualisieren              |
| PATCH   | /api/taxis/{id}/deactivate  | Taxi abmelden                       |
| GET     | /api/trips                  | Auftraege abrufen (mit Filter)      |
| GET     | /api/trips/{id}             | Einzelauftrag abrufen               |
| POST    | /api/trips                  | Auftrag erstellen (Mitarbeiter)     |
| PATCH   | /api/trips/{id}/accept      | Auftrag annehmen (Taxi)         |
| PATCH   | /api/trips/{id}/arrive      | Taxi am Abholort                |
| PATCH   | /api/trips/{id}/start       | Passagiere im Taxi              |
| PATCH   | /api/trips/{id}/release     | Angenommenen Auftrag zurueckgeben |
| PATCH   | /api/trips/{id}/complete    | Auftrag abschliessen (Taxi)     |
| PATCH   | /api/trips/{id}/cancel      | Auftrag stornieren              |
| GET     | /api/dispatch               | Dispo-Uebersicht (alle Daten)       |

## Disposition

Die Karte laesst sich ein- und ausblenden; die letzten Fahrten stehen in einem
scrollbaren Dialog. „Nur Karte anzeigen“ nutzt die gesamte Browserflaeche und
zeigt die Kennzahlen oben rechts. „Dispo einblenden“ oder Escape beendet diese Ansicht.
Taxi-Marker sind blau bei freien Fahrzeugen, gelb bei der Abholung, gruen bei
Passagieren im Taxi und rot bei einem zugewiesenen Auftrag mit ueber fuenf Minuten
Wartezeit vor dem Einsteigen. Bei mehreren Auftraegen hat Rot Vorrang vor Gruen.
Taxi-Marker oeffnen die bestaetigt eingestiegenen Gruppen und noch abzuholende
Bestellungen. Die Namen sind die bestellenden Personen, nicht alle Gruppenmitglieder.
Auftragspunkte zeigen ein Personensymbol; die bestellende Person und Anzahl Personen
erscheinen bei Hover oder Tastaturfokus. „Namen auf Karte anzeigen“ blendet diese
dauerhaft ein, auch im Karten-Vollbild. Rot/Gruen folgt denselben Regeln wie die
Auftragsfelder. Ein Klick zeigt Personalnummer und Fahrtdetails.
Die Statistik zaehlt Auftraege mit Bestelldatum am heutigen
Datenbanktag. Offene Auftraege und die Fahrtenhistorie bleiben ueber Mitternacht
erhalten. Taxis werden nicht automatisch abgemeldet; nach zwei Minuten ohne
Lebenszeichen zeigt die Dispo sie als nicht verbunden an.

## Standort-Algorithmus

Platzkette: `E – F – H – I – A – B – C – D – T – G – P – W`

- Alpha (A) ist das Zentrum / Hauptquartier.
- E und W sind die entferntesten Enden.
- Prioritaet: Auftraege an den Raendern (E-Seite oder W-Seite) erhalten eine hoehere Prioritaet,
  damit das Taxi effizient bis ans Ende faehrt, bevor es zurueckkehrt.
- Score = Distanz (Taxi→Abholort) + 0.5 × Randnaehe-Malus + 2 × Seitenwechsel-Malus
- Niedrigster Score = hoechste Prioritaet.
- Taxis auf der E-Seite priorisieren Auftraege auf der E-Seite und umgekehrt.

## Kapazitaetswarnung

- Sitzplatzkapazitaet je Taxi (1–16; konfigurierbar bei der Anmeldung).
- Die Fahrzeugnummer ist die eindeutige Taxi-Kennung und bei der Anmeldung Pflicht.
  Eine Funknummer kann optional ergänzt werden. Bestehende aktive Anmeldungen ohne
  Fahrzeugnummer müssen diese ergänzen; zugewiesene Fahrten bleiben dabei erhalten.
- Nach dem Abmelden kann eine andere Person dasselbe Fahrzeug anmelden. Der Fahrer
  wird bei der Auftragsannahme festgehalten und für diese Fahrt nicht überschrieben.
- Pro Personalnummer ist nur ein Fahrzeug aktiv. Bei der Anmeldung eines anderen
  Fahrzeugs werden laufende Auftraege uebertragen und bisherige Fahrzeuge abgemeldet.
  Das neue Fahrzeug muss genug Sitzplaetze fuer alle laufenden Auftraege haben.
  Eine bisherige Positionsschaetzung wird dabei beendet; Fahrtenstatus und Historie bleiben erhalten.
- Der Fahrer kann bewusst einen Auftrag annehmen, auch wenn die Kapazitaet ueberschritten ist.
- Solche Auftraege werden mit `overflow_warning = 1` markiert und in der UI rot gekennzeichnet.

## Identitaet und Zugriff

Personalnummer und Name werden fuer die Zuordnung von Fahrten erfasst, aber aktuell
nicht gegen ein Verzeichnis oder einen Login-Dienst validiert. Auch die Rollenwahl
ist keine Zugriffskontrolle; fuer produktive Dispo-Berechtigungen ist eine
Authentifizierung/Autorisierung (z. B. Unternehmens-SSO) erforderlich.
Auf Wunsch werden Personalnummer und Name lokal im Browser fuer das naechste
Oeffnen vorausgefuellt. Die Angaben koennen auf der Profilseite geloescht werden;
die laufende Sitzung bleibt davon unberuehrt. Auf gemeinsam genutzten Geraeten
koennen andere Personen die gespeicherten Angaben sehen.

## Flughafenkarte

`frontend/public/map.svg` ist eine massstabsgetreue Karte des Flughafens mit allen
160 Standplaetzen des Katalogs. Sie braucht zur Laufzeit keinen externen Kartendienst.

- **Projektion:** lokale Tangentialebene, 1 SVG-Einheit = 1 Meter, Norden oben.
  Fixpunkt ist The Circle (47.4504539, 8.5652724). Eine GPS-Position wird so umgerechnet:

  ```
  x = (lon - 8.5652724) * 75193.1 + 2350
  y = 1900 - (lat - 47.4504539) * 111194.9
  ```

  Die Werte stehen auch in `<metadata id="m-georef">` der SVG und in
  `frontend/src/data/airportMap.js`. Der Fehler im Kartenausschnitt liegt unter 1 m.
- **Quelle:** OpenStreetMap (© OpenStreetMap-Mitwirkende, ODbL). Die App zeigt den
  Quellenhinweis auf jeder Karte an; er muss erhalten bleiben.
- **Standplaetze:** 158 Positionen stammen aus OSM (`aeroway=parking_position`).
  W51 und B31 fehlen dort und sind aus den Nachbarstaenden hergeleitet (auf der
  Karte gestrichelt). H13 ist in OSM als zweites „H14" erfasst und wird per
  Objekt-ID korrigiert. Die Zuordnung wurde mit der AOP-Karte abgeglichen.
- **Nicht fuer sicherheitskritische Zwecke** und nicht zur Navigation gedacht.

Karte, `airportMap.js`, `airportRoads.json` und `backend/config/stand_coordinates.php` neu erzeugen:

```bash
python3 tools/build_airport_map.py            # nutzt den Cache in tools/osm-cache/
python3 tools/build_airport_map.py --refresh  # OSM-Daten neu laden
```

Neue Standnummern werden in `frontend/src/data/standCatalog.json` eingetragen;
der Generator meldet Katalog-Staende ohne Koordinate.

## GPS, Geofence und Standplatz-Fallback

GPS startet nie von selbst: Die Fahrerin aktiviert es bei der Anmeldung
(„Standort per GPS bestimmen") oder in der Taxi-Ansicht und erteilt dem Browser die
Standortfreigabe. Nach einem Reload wird ein aktiviertes GPS wieder aufgenommen.

- **Innerhalb des Flughafenbereichs** (2 km um The Circle) wird hoechstens alle
  15 Sekunden der letzte Fix gespeichert. Zone und – bis 45 m Abstand – der naechste
  Stand werden automatisch gesetzt. Waehlt die Fahrerin den Stand von Hand, gilt
  diese Angabe, bis sich das Taxi mehr als 60 m entfernt.
- **Ausserhalb des Bereichs** erscheint „Du bist ausser Reichweite". Der Fix wird
  verworfen, auf dem Server geloescht und von der API abgelehnt; es gilt der
  eingetragene Standplatz.
- **Ohne Signal** gilt ebenfalls der Standplatz. Ein gespeicherter Fix, der aelter
  als 2 Minuten ist (z. B. nach geschlossenem Tab), wird ignoriert.
- „GPS aus" und „Abmelden" loeschen den Fix sofort.
- Bei einem eindeutig zugewiesenen Auftrag meldet GPS die Ankunft automatisch,
  wenn zwei mindestens zwei Sekunden auseinanderliegende Messungen mit hoechstens
  25 m Genauigkeitsradius innerhalb von 25 m um einen bekannten Abholstand liegen.
  Die manuelle Ankunftsbestaetigung bleibt moeglich und aktualisiert ebenfalls
  den gespeicherten Standplatz.
- Ohne frischen GPS-Fix wird ein angenommener Auftrag automatisch als „Taxi ist
  vor Ort“ markiert, wenn der eingetragene exakte Stand dem Abholstand entspricht.
  Das gilt bei der Annahme, beim Aktualisieren des Standorts und nach dem Abschliessen
  einer Fahrt am Abholstand eines Folgeauftrags. Nur dieselbe Zone oder eine
  geschaetzte Kartenposition genuegt nicht. Das Einsteigen bleibt manuell.

**Strassenschaetzung ohne GPS:** Dispo und Passagier sehen bei einem eindeutig
zugewiesenen Auftrag eine markierte Positionsschaetzung mit 30 km/h entlang
verbundener OSM-Strassen. Start und Ziel muessen bekannte Standpositionen sein
und hoechstens 100 m vom jeweiligen Strassenabschnitt liegen. Die Verbindung vom
Stand zur naechsten erfassten Strasse und von dort zum Zielstand ist geschaetzt
und kann ueber Bereiche ohne eingezeichnete Fahrstrasse fuehren. Die OSM-Daten sind
auf das mit dem Dock-E-Tunnel verbundene interne Service-Netz beschraenkt
(in OSM fuer die Oeffentlichkeit mit `access=no` markiert), mit gezielt erfassten
internen Verbindungen in Tango, Golf und am Tunnelkreisverkehr. Oeffentliche
Strassen und die Tor-101-Ausfahrt werden nicht fuer Routen verwendet. Fehlt eine
interne Verbindung, wird keine Ausweichroute ueber Landside erzeugt. Nur die beiden
Tunnelroehren zwischen Foxtrot und Echo werden mit 50 km/h berechnet, die Zufahrten,
Kreisverkehre und Verbindungen zum Stand mit 30 km/h. Die Daten sind
auf dem Vorfeld oft unvollstaendig; fehlt eine gerichtete Verbindung, bei mehreren
aktiven Auftraegen oder veralteter Taxi-Verbindung wird nur der letzte Standplatz
angezeigt. Eine Standortkorrektur oder GPS-Aktualisierung beendet die bisherige
Schaetzung; nach einer bestaetigten Abholung kann sie erneut beginnen. Der Marker
bleibt vor dem Ziel stehen, bis die Ankunft bestaetigt wird.
Das ist weder ein tatsaechlicher Standort noch eine Navigationsanweisung.

**Sortierung der offenen Auftraege**

| Situation | Reihenfolge |
|---|---|
| Frischer GPS-Fix | Luftlinie vom Taxi zum Abholort (Stand, sonst Zonenmittelpunkt) |
| Kein GPS | zuerst Auftraege am selben Standplatz, danach Zonenprioritaet (siehe oben) |

Die Fahrzeit-Schaetzung rechnet mit Luftlinie × 1.4 und 30 km/h (Echo ↔ Foxtrot
50 km/h). Der Umwegfaktor ist eine Annahme und nicht mit echten Fahrten kalibriert.

**Gelernte Standpositionen:** Hat die Fahrerin ihren Stand von Hand bestaetigt und
ist das GPS auf hoechstens 25 m genau, kann sie die Position bestaetigen.
Gespeichert wird ein Mittelwert je Stand und je Taxi/Stand, keine Route;
Ausreisser (mindestens 50 m Abweichung) werden abgelehnt. Sobald drei Taxis einen
Stand bestaetigt haben, ersetzt der Mittelwert die Kartenkoordinate.

Da die API nicht authentifiziert ist, koennen GPS- und Standdaten gefaelscht
werden. Der GPS-Standort eines Taxis wird Bestellenden nur waehrend ihrer aktiven
Fahrt angezeigt; der Standort von Passagieren wird nie an den Server gesendet.
