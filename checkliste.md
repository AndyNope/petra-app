# PETRA-Webapp: Umsetzungsliste

Stand: 10.12.2026. Geprüft heisst: im Docker-Stack per API-Test und im Browser nachvollzogen.

## Identität und Wiederherstellung

- [x] Vor dem Start Personalnummer, Vorname, Nachname und Rolle erfassen.
- [x] Rolle über „Ich bin“ auswählen: Taxi Driver, Passenger oder Dispo.
- [x] Profil, aktive Taxi-Anmeldung und Bestellung im `sessionStorage` halten; nach Reload geprüft.
- [x] Sitzungsdaten nach Personalnummer trennen, damit Profile im selben Browser nicht vermischt werden.
- [x] Gespeicherte Taxi-Anmeldung nach Reload gegen den Server prüfen; ist sie nicht mehr aktiv, neu anmelden.
- [x] Personendaten, Taxi-Kapazität (1–16 Plätze) und Fahrtdaten in API und Datenbank abbilden.
- [x] Funknummer und Sitzplätze des letzten Einsatzes als Vorschlag merken.
- [x] Datenbankmigration gegen das alte Schema getestet (MariaDB 10.11, Daten bleiben erhalten).
- [ ] **Offen (durch dich):** Migration `backend/migrations/2026-12-09_identity_capacity_trip-status.sql`
      einmal auf der produktiven Datenbank ausführen – vor dem nächsten Deploy. Sie ist nicht
      wiederholbar; ein zweiter Lauf bricht mit „Duplicate column“ ab.

## Buchung und Fahrtstatus

- [x] Abholort: zuerst Zonenbuchstaben, danach die vorhandenen Standnummern als Kacheln; dasselbe für das Ziel.
- [x] Zone und Stand lassen sich auch direkt auf der Karte antippen.
- [x] „Meinen Standort verwenden“ schlägt den nächsten Stand vor (nur im Flughafenbereich; wird nicht gespeichert).
- [x] Passagierzahl wählen und auf Wunsch für weitere Fahrten merken.
- [x] Identische Abhol- und Zielorte werden abgelehnt.
- [x] Fahrtstatus: angefragt → angenommen → am Abholort → Passagiere im Taxi → abgeschlossen; dazu storniert.
- [x] Passagier sieht Verlauf, Taxi, Fahrer:in, Sitzplätze und geschätzte Ankunft; Bestellung stornierbar bis zum Einsteigen.
- [x] Taxi kann einen angenommenen Auftrag zurückgeben; Abmelden mit aktiver Fahrt ist gesperrt.
- [x] Fahrer-/Bestellerangaben, Wartezeit und Status in Taxi- und Dispo-Ansicht.
- [x] Dispo kann offene Aufträge stornieren und sieht Taxis ohne Verbindung.
- [x] Neue Aufträge: Hervorhebung in Liste und Karte, Tonsignal und Vibration (Schalter „Ton an“, auch in der Dispo).

## Karte, GPS und Gestaltung

- [x] Georeferenzierte Karte [map.svg](./frontend/public/map.svg) aus OpenStreetMap: 1 Einheit = 1 m, Fixpunkt The Circle.
- [x] Karte in allen drei Ansichten mit Zoom/Verschieben, Taxis, Aufträgen, Route und Animationen.
- [x] GPS nur nach Freigabe; im Bereich werden Zone und Stand automatisch geführt, die manuelle Standortwahl entfällt.
- [x] Geofence 2 km um The Circle: ausserhalb „Du bist ausser Reichweite“, Fix wird verworfen, Standplatz gilt.
      Mit simulierten Positionen innerhalb und ausserhalb geprüft.
- [x] Aufträge mit GPS nach Luftlinie zum Abholort sortieren; ohne GPS gleicher Standplatz zuerst, sonst Zonenpriorität.
- [x] Veraltete GPS-Fixes (älter als 2 Minuten) werden ignoriert.
- [x] Bestätigte GPS-Messungen je Stand mitteln; ab drei Taxis ersetzt der Mittelwert die Kartenkoordinate.
- [x] Gestaltung in Richtung Uber/Bolt: Karte oben, Bottom-Sheet, grosse Kacheln, schwarze Hauptaktionen.
- [ ] **Offen:** Test mit echtem GPS auf einem Gerät auf dem Vorfeld (bisher nur simulierte Positionen).
- [ ] **Offen (zurückgestellt):** Unternehmens-Login/API-Authentifizierung. Bis dahin sind Personalnummer,
      Rolle sowie GPS- und Standdaten ungeprüfte Eingaben.

> **Hinweis zum Geofence:** P37 liegt 1968 m von The Circle entfernt – nur 32 m innerhalb der 2-km-Grenze.
> Mit üblicher GPS-Streuung kann dort „ausser Reichweite“ erscheinen. Ein Radius von 2,5 km würde alle
> Stände mit Reserve abdecken; der Wert steht in `frontend/src/utils/constants.js` und
> `backend/config/algorithm.php`.

## AOP-Standkennungen

160 Kennungen in 12 Zonen, gepflegt in [standCatalog.json](./frontend/src/data/standCatalog.json):

- A: 02, 03, 04, 05, 07, 08, 09, 10, 11, 13, 15, 17, 44, 46, 48, 49, 57
- B: 31, 33, 35, 36, 37, 38, 39, 41, 43, 45
- C: 50–60
- D: 01, 03–17
- E: 19, 20, 23, 26, 27, 32–37, 42–58, 62, 64, 67
- F: 70, 71, 72
- G: 01–06, 11–14
- H: 13, 14, 15, 16
- I: 01–05
- P: 31–37
- T: 41–47, 50–56, 60–63
- W: 01–05, 21–23, 30, 40–47, 50–60

Korrekturen gegenüber der abgetippten Liste, in der AOP-Karte nachgesehen:

- **A19 → A10** und **E29 → E20**: Die AOP-Karte zeigt A10 und E20; A19 und E29 gibt es dort nicht.
- C67 → C57 (bereits früher bestätigt).

Koordinaten:

- 158 Stände aus OpenStreetMap, Lage mit der AOP-Karte abgeglichen.
- **W51 und B31 sind hergeleitet** (in OSM nicht vorhanden; auf der Karte gestrichelt), Unsicherheit ca. ±40 m.
- H13 ist in OSM als zweites „H14“ erfasst und wird korrigiert.
- In OSM, aber nicht im Katalog: A42, D02, W33 (nicht dargestellt).

Die frühere schematische Übersicht liegt als [stations.svg](./frontend/public/stations.svg) vor.
