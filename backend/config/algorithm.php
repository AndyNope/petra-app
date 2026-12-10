<?php
declare(strict_types=1);

/**
 * Standort-Algorithmus fuer ZRH Vorfeld-Taxis.
 *
 * Geordnete Positionen-Liste: E-Seite links, A als Zentrum, W-Seite rechts.
 * Index 0 = E (aeusserstes Ende), Index 11 = W (aeusserstes Ende).
 */

const POSITIONS = ['E', 'F', 'H', 'I', 'A', 'B', 'C', 'D', 'T', 'G', 'P', 'W'];

/**
 * Gibt den numerischen Index einer Position zurueck.
 */
function positionIndex(string $zone): int
{
    $idx = array_search(strtoupper($zone), POSITIONS, true);
    if ($idx === false) {
        throw new InvalidArgumentException("Unbekannte Position: {$zone}");
    }
    return (int)$idx;
}

/**
 * Berechnet die "Distanz" zwischen zwei Positionen als Index-Abstand.
 */
function positionDistance(string $from, string $to): int
{
    return abs(positionIndex($from) - positionIndex($to));
}

/**
 * Berechnet einen Prioritaets-Score fuer einen Auftrag relativ zum Taxi-Standort.
 *
 * Niedrigerer Score = hoehere Prioritaet.
 *
 * Logik:
 *  - Basis: Distanz vom Taxi zum Abholort
 *  - Bonus (Malus reduzieren): Auftraege, deren Abholort nahe dem Rand liegt (E oder W),
 *    erhalten einen Abzug, damit das Taxi die Aussenbereiche bevorzugt mitnimmt
 *    und die Strecke effizient nutzt.
 *  - Wert am Rand: Index 0 (E) oder Index 11 (W) => Edge-Score = 0
 *    Wert in Mitte (A, Index 4) => Edge-Score = 4
 */
function tripPriorityScore(string $taxiZone, array $trip): float
{
    $pickupIdx  = positionIndex($trip['pickup_zone']);
    $dropoffIdx = positionIndex($trip['dropoff_zone']);
    $taxiIdx    = positionIndex($taxiZone);

    $centerIdx = positionIndex('A'); // Index 4

    // Distanz Taxi -> Abholort
    $distToPickup = abs($taxiIdx - $pickupIdx);

    // Wie weit liegt der Abholort vom Rand entfernt? Je naeher am Rand, desto besser.
    $edgePenalty = min($pickupIdx, count(POSITIONS) - 1 - $pickupIdx);

    // Ist der Auftrag auf der gleichen Seite wie das Taxi? Bonus geben.
    $sameSide = (
        ($taxiIdx <= $centerIdx && $pickupIdx <= $centerIdx) ||
        ($taxiIdx >  $centerIdx && $pickupIdx >  $centerIdx)
    ) ? 0 : 2;

    return $distToPickup + $edgePenalty * 0.5 + $sameSide;
}

/**
 * Sortiert eine Liste offener Auftraege nach Prioritaet fuer ein bestimmtes Taxi.
 *
 * @param string $taxiZone  Aktueller Standort des Taxis
 * @param array  $trips     Liste von Trip-Arrays aus der Datenbank
 * @return array Sortierte Trips (hoechste Prioritaet zuerst)
 */
function sortTripsByPriority(string $taxiZone, array $trips, ?string $taxiStand = null): array
{
    $taxiStand = strtoupper(trim((string)$taxiStand));
    usort($trips, function (array $a, array $b) use ($taxiZone, $taxiStand): int {
        $standA = strtoupper(trim((string)($a['pickup_detail'] ?? '')));
        $standB = strtoupper(trim((string)($b['pickup_detail'] ?? '')));
        $sameStandA = $taxiStand !== '' && $standA === $taxiStand;
        $sameStandB = $taxiStand !== '' && $standB === $taxiStand;
        if ($sameStandA !== $sameStandB) {
            return $sameStandA ? -1 : 1;
        }

        $scoreA = tripPriorityScore($taxiZone, $a);
        $scoreB = tripPriorityScore($taxiZone, $b);
        return $scoreA <=> $scoreB;
    });
    return $trips;
}

function gpsDistanceMeters(float $lat1, float $lon1, float $lat2, float $lon2): float
{
    $earthRadius = 6371000;
    $latDelta = deg2rad($lat2 - $lat1);
    $lonDelta = deg2rad($lon2 - $lon1);
    $a = sin($latDelta / 2) ** 2
        + cos(deg2rad($lat1)) * cos(deg2rad($lat2)) * sin($lonDelta / 2) ** 2;
    return $earthRadius * 2 * atan2(sqrt($a), sqrt(1 - $a));
}

function isWithinAirportGeofence(float $latitude, float $longitude): bool
{
    return gpsDistanceMeters($latitude, $longitude, 47.4504539, 8.5652724) <= 2000;
}

/**
 * Kartenkoordinaten aller Katalog-Staende: ['A02' => [lat, lon], ...].
 * Die Datei wird von tools/build_airport_map.py aus OpenStreetMap-Daten erzeugt.
 */
function standCoordinates(): array
{
    static $coordinates = null;
    if ($coordinates === null) {
        $coordinates = require __DIR__ . '/stand_coordinates.php';
    }
    return $coordinates;
}

/**
 * Mittelpunkt jeder Zone als Mittelwert ihrer Standplaetze: ['A' => [lat, lon], ...].
 */
function zoneCenters(): array
{
    static $centers = null;
    if ($centers === null) {
        $sums = [];
        foreach (standCoordinates() as $standId => [$latitude, $longitude]) {
            $zone = substr((string)$standId, 0, 1);
            $sums[$zone] ??= [0.0, 0.0, 0];
            $sums[$zone][0] += $latitude;
            $sums[$zone][1] += $longitude;
            $sums[$zone][2]++;
        }
        $centers = [];
        foreach ($sums as $zone => [$latitudeSum, $longitudeSum, $count]) {
            $centers[$zone] = [$latitudeSum / $count, $longitudeSum / $count];
        }
    }
    return $centers;
}

/**
 * Koordinate eines Abhol- oder Zielorts.
 * Reihenfolge: von mindestens drei Taxis gelernter Stand, Kartenstand, Zonenmittelpunkt.
 *
 * @return array{0: float, 1: float}|null
 */
function locationCoordinates(string $zone, ?string $standId, array $learnedStands = []): ?array
{
    $standId = strtoupper(trim((string)$standId));
    if ($standId !== '') {
        foreach ($learnedStands as $stand) {
            if (strtoupper((string)$stand['stand_id']) === $standId && (int)$stand['sample_count'] >= 3) {
                return [(float)$stand['latitude'], (float)$stand['longitude']];
            }
        }
        $coordinates = standCoordinates();
        if (isset($coordinates[$standId])) {
            return $coordinates[$standId];
        }
    }
    return zoneCenters()[strtoupper(trim($zone))] ?? null;
}

/**
 * Sortiert offene Auftraege nach Luftlinie vom Taxi-GPS zum Abholort und ergaenzt
 * jede Fahrt um `pickup_distance_m`. Auftraege ohne bekannte Koordinate stehen am Ende.
 */
function sortTripsByGps(float $latitude, float $longitude, array $trips, array $learnedStands = []): array
{
    foreach ($trips as &$trip) {
        $pickup = locationCoordinates(
            (string)$trip['pickup_zone'],
            $trip['pickup_detail'] ?? null,
            $learnedStands
        );
        $trip['pickup_distance_m'] = $pickup === null
            ? null
            : (int)round(gpsDistanceMeters($latitude, $longitude, $pickup[0], $pickup[1]));
    }
    unset($trip);

    usort($trips, static function (array $a, array $b): int {
        $distanceA = $a['pickup_distance_m'] ?? PHP_INT_MAX;
        $distanceB = $b['pickup_distance_m'] ?? PHP_INT_MAX;
        return $distanceA !== $distanceB
            ? $distanceA <=> $distanceB
            : strcmp((string)$a['requested_at'], (string)$b['requested_at']);
    });

    return $trips;
}

/**
 * Gibt alle gueltigen Positionsbuchstaben zurueck.
 */
function validZones(): array
{
    return POSITIONS;
}
