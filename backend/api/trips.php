<?php
declare(strict_types=1);

require_once __DIR__ . '/../config/database.php';
require_once __DIR__ . '/../config/algorithm.php';
require_once __DIR__ . '/../middleware/helpers.php';

setCorsHeaders();
handlePreflight();

$method = $_SERVER['REQUEST_METHOD'];

$pathParts = array_values(array_filter(
    explode('/', parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH))
));

$action = null;
$tripId = null;
if (count($pathParts) >= 3) {
    $last = $pathParts[count($pathParts) - 1];
    if (in_array($last, ['accept', 'arrive', 'start', 'complete', 'cancel', 'release'], true)) {
        $action = $last;
        $tripId = (int) $pathParts[count($pathParts) - 2];
    } elseif (is_numeric($last)) {
        $tripId = (int) $last;
    }
}

/**
 * Laedt einen Auftrag samt Angaben zum zugewiesenen Taxi. Der GPS-Standort wird nur
 * waehrend einer aktiven Fahrt und nur bei frischem Fix (max. 2 Minuten alt) geliefert.
 */
function fetchTrip(PDO $pdo, int $tripId): array|false
{
    $stmt = $pdo->prepare(
        "SELECT t.*,
                tx.radio_id AS taxi_radio_id,
                tx.vehicle_number AS taxi_vehicle_number,
                (SELECT COUNT(*) FROM trips active_trip
                 WHERE active_trip.taxi_id = t.taxi_id
                   AND active_trip.status IN ('accepted', 'arrived', 'in_progress')) AS taxi_active_trips,
                TIMESTAMPDIFF(SECOND, t.accepted_at, NOW()) AS accepted_seconds,
                TIMESTAMPDIFF(SECOND, t.started_at, NOW()) AS started_seconds,
                TIMESTAMPDIFF(SECOND, tx.last_seen, NOW()) AS taxi_seconds_since_seen,
                tx.position AS taxi_position,
                tx.position_detail AS taxi_position_detail,
                tx.capacity AS taxi_capacity,
                COALESCE(t.driver_first_name, CASE WHEN t.status IN ('accepted', 'arrived', 'in_progress')
                         THEN tx.driver_first_name END) AS driver_first_name,
                COALESCE(t.driver_last_name, CASE WHEN t.status IN ('accepted', 'arrived', 'in_progress')
                         THEN tx.driver_last_name END) AS driver_last_name,
                CASE WHEN t.status IN ('accepted', 'arrived', 'in_progress')
                          AND tx.gps_updated_at >= NOW() - INTERVAL 120 SECOND
                     THEN tx.latitude END AS taxi_latitude,
                CASE WHEN t.status IN ('accepted', 'arrived', 'in_progress')
                          AND tx.gps_updated_at >= NOW() - INTERVAL 120 SECOND
                     THEN tx.longitude END AS taxi_longitude
         FROM trips t LEFT JOIN taxis tx ON tx.id = t.taxi_id
         WHERE t.id = ?"
    );
    $stmt->execute([$tripId]);
    return $stmt->fetch();
}

function refreshTaxiLoad(PDO $pdo, int $taxiId): int
{
    $loadStmt = $pdo->prepare(
        "SELECT COALESCE(SUM(passengers), 0)
         FROM trips WHERE taxi_id = ? AND status IN ('accepted', 'arrived', 'in_progress')"
    );
    $loadStmt->execute([$taxiId]);
    $currentLoad = (int)$loadStmt->fetchColumn();
    $pdo->prepare("UPDATE taxis SET occupied = ? WHERE id = ?")->execute([$currentLoad, $taxiId]);
    return $currentLoad;
}

try {
    $pdo = db();

    // GET /api/trips - Offene Auftraege (optional ?taxi_id=X fuer Prio-Sortierung)
    if ($method === 'GET' && $tripId === null) {
        $statusFilter = $_GET['status'] ?? 'pending';
        $taxiId       = isset($_GET['taxi_id']) ? (int)$_GET['taxi_id'] : null;
        $tripIdFilter = isset($_GET['trip_id']) ? (int)$_GET['trip_id'] : null;

        if ($tripIdFilter) {
            $trip = fetchTrip($pdo, $tripIdFilter);
            if (!$trip) {
                errorResponse('Auftrag nicht gefunden.', 404);
            }
            jsonResponse($trip);
        }

        $allowedStatuses = ['pending', 'accepted', 'arrived', 'in_progress', 'completed', 'all'];
        if (!in_array($statusFilter, $allowedStatuses, true)) {
            $statusFilter = 'pending';
        }

        if ($statusFilter === 'all') {
            $stmt = $pdo->query(
                "SELECT t.*, tx.radio_id AS taxi_radio_id, tx.position AS taxi_position,
                        TIMESTAMPDIFF(SECOND, t.requested_at, NOW()) AS waiting_seconds
                 FROM trips t LEFT JOIN taxis tx ON tx.id = t.taxi_id
                 ORDER BY t.requested_at DESC LIMIT 200"
            );
        } else {
            $stmt = $pdo->prepare(
                "SELECT t.*, tx.radio_id AS taxi_radio_id, tx.position AS taxi_position,
                        TIMESTAMPDIFF(SECOND, t.requested_at, NOW()) AS waiting_seconds
                 FROM trips t LEFT JOIN taxis tx ON tx.id = t.taxi_id
                 WHERE t.status = ?
                 ORDER BY t.requested_at ASC"
            );
            $stmt->execute([$statusFilter]);
        }
        $trips = $stmt->fetchAll();

        // Prio-Sortierung fuer Taxi-Ansicht
        if ($taxiId && $statusFilter === 'pending') {
            // Lebenszeichen: die Taxi-Ansicht fragt offene Auftraege alle paar Sekunden ab.
            $pdo->prepare("UPDATE taxis SET last_seen = NOW() WHERE id = ? AND active = 1")
                ->execute([$taxiId]);

            $taxiStmt = $pdo->prepare(
                "SELECT position, position_detail, latitude, longitude,
                        (gps_updated_at >= NOW() - INTERVAL 120 SECOND) AS gps_fresh
                 FROM taxis WHERE id = ? AND active = 1"
            );
            $taxiStmt->execute([$taxiId]);
            $taxi = $taxiStmt->fetch();
            if ($taxi) {
                $hasFreshGps = $taxi['latitude'] !== null
                    && $taxi['longitude'] !== null
                    && (int)$taxi['gps_fresh'] === 1;
                if ($hasFreshGps) {
                    // Naehe-Sortierung: gelernte Staende (>= 3 Taxis) vor Kartenkoordinaten.
                    $stands = $pdo->query(
                        "SELECT stand_id, latitude, longitude, sample_count
                         FROM stand_positions WHERE sample_count >= 3"
                    )->fetchAll();
                    $trips = sortTripsByGps(
                        (float)$taxi['latitude'],
                        (float)$taxi['longitude'],
                        $trips,
                        $stands
                    );
                } else {
                    // Ohne GPS: gleicher Standplatz zuerst, sonst Zonenprioritaet.
                    $trips = sortTripsByPriority(
                        $taxi['position'],
                        $trips,
                        $taxi['position_detail']
                    );
                }
            }
        }

        jsonResponse($trips);
    }

    // GET /api/trips/{id} - Einzelnen Auftrag abrufen
    if ($method === 'GET' && $tripId && $action === null) {
        $trip = fetchTrip($pdo, $tripId);
        if (!$trip) {
            errorResponse('Auftrag nicht gefunden.', 404);
        }
        jsonResponse($trip);
    }

    // POST /api/trips - Neuen Auftrag erstellen (Mitarbeiter)
    if ($method === 'POST' && $tripId === null) {
        $body = requestBody();
        requireFields($body, [
            'pickup_zone',
            'dropoff_zone',
            'passengers',
            'requester_employee_number',
            'requester_first_name',
            'requester_last_name',
        ]);

        $pickupZone   = strtoupper(trim((string)$body['pickup_zone']));
        $dropoffZone  = strtoupper(trim((string)$body['dropoff_zone']));
        $pickupDetail = strtoupper(trim((string)($body['pickup_detail'] ?? ''))) ?: null;
        $dropoffDetail= strtoupper(trim((string)($body['dropoff_detail'] ?? ''))) ?: null;
        $employeeNumber = trim((string)$body['requester_employee_number']);
        $firstName = trim((string)$body['requester_first_name']);
        $lastName = trim((string)$body['requester_last_name']);
        $passengers   = max(1, (int)$body['passengers']);

        if (!in_array($pickupZone, validZones(), true)) {
            errorResponse('Ungueltige Abholposition: ' . $pickupZone);
        }
        if (!in_array($dropoffZone, validZones(), true)) {
            errorResponse('Ungueltige Zielposition: ' . $dropoffZone);
        }
        if (
            ($pickupDetail !== null && strlen($pickupDetail) > 20) ||
            ($dropoffDetail !== null && strlen($dropoffDetail) > 20)
        ) {
            errorResponse('Standnummer darf maximal 20 Zeichen lang sein.');
        }
        if ($pickupZone === $dropoffZone && $pickupDetail === $dropoffDetail) {
            errorResponse('Abhol- und Zielort dürfen nicht identisch sein.');
        }
        if ($passengers < 1 || $passengers > 16) {
            errorResponse('Anzahl Mitfahrende muss zwischen 1 und 16 liegen.');
        }
        if ($employeeNumber === '' || strlen($employeeNumber) > 32) {
            errorResponse('Personalnummer muss zwischen 1 und 32 Zeichen lang sein.');
        }
        if ($firstName === '' || strlen($firstName) > 60 || $lastName === '' || strlen($lastName) > 60) {
            errorResponse('Vor- und Nachname müssen jeweils zwischen 1 und 60 Zeichen lang sein.');
        }

        $stmt = $pdo->prepare(
            "INSERT INTO trips (
                pickup_zone, pickup_detail, dropoff_zone, dropoff_detail,
                requester_employee_number, requester_first_name, requester_last_name, passengers
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        );
        $stmt->execute([
            $pickupZone,
            $pickupDetail,
            $dropoffZone,
            $dropoffDetail,
            $employeeNumber,
            $firstName,
            $lastName,
            $passengers,
        ]);
        jsonResponse(fetchTrip($pdo, (int)$pdo->lastInsertId()), 201);
    }

    // PATCH /api/trips/{id}/accept - Auftrag annehmen (Taxi)
    if ($method === 'PATCH' && $tripId && $action === 'accept') {
        $body   = requestBody();
        $taxiId = isset($body['taxi_id']) ? (int)$body['taxi_id'] : 0;
        if (!$taxiId) {
            errorResponse('taxi_id fehlt.');
        }

        // Die Taxizeile serialisiert gleichzeitige Annahmen desselben Fahrzeugs.
        $pdo->beginTransaction();
        $taxi = $pdo->query(
            "SELECT *, (gps_updated_at >= NOW() - INTERVAL 120 SECOND) AS gps_fresh
             FROM taxis WHERE id = {$taxiId} AND active = 1 FOR UPDATE"
        )->fetch();
        if (!$taxi) {
            $pdo->rollBack();
            errorResponse('Taxi nicht gefunden.', 404);
        }

        $trip = $pdo->query("SELECT * FROM trips WHERE id = {$tripId} AND status = 'pending'")->fetch();
        if (!$trip) {
            $pdo->rollBack();
            errorResponse('Auftrag nicht verfuegbar.', 409);
        }

        // Aktuelle Last des Taxis ermitteln
        $loadStmt = $pdo->prepare(
            "SELECT COALESCE(SUM(passengers), 0)
             FROM trips WHERE taxi_id = ? AND status IN ('accepted', 'arrived', 'in_progress')"
        );
        $loadStmt->execute([$taxiId]);
        $currentLoad = (int)$loadStmt->fetchColumn();
        $newLoad     = $currentLoad + (int)$trip['passengers'];
        $overflow    = $newLoad > (int)$taxi['capacity'] ? 1 : 0;
        $activeStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM trips WHERE taxi_id = ? AND status IN ('accepted', 'arrived', 'in_progress')"
        );
        $activeStmt->execute([$taxiId]);
        $hasActiveTrips = (int)$activeStmt->fetchColumn() > 0;

        $updateStmt = $pdo->prepare(
            "UPDATE trips
             SET taxi_id = ?, status = 'accepted', accepted_at = NOW(), overflow_warning = ?,
                 approach_start_zone = ?, approach_start_detail = ?, route_estimate_valid = ?,
                 driver_employee_number = ?, driver_first_name = ?, driver_last_name = ?
             WHERE id = ? AND status = 'pending'"
        );
        $canEstimate = !$hasActiveTrips && (int)$taxi['gps_fresh'] !== 1;
        $updateStmt->execute([
            $taxiId, $overflow, $taxi['position'], $taxi['position_detail'], $canEstimate ? 1 : 0,
            $taxi['driver_employee_number'], $taxi['driver_first_name'], $taxi['driver_last_name'], $tripId,
        ]);

        if ($updateStmt->rowCount() === 0) {
            $pdo->rollBack();
            errorResponse('Auftrag konnte nicht angenommen werden.', 409);
        }

        if ($hasActiveTrips) {
            $pdo->prepare(
                "UPDATE trips SET route_estimate_valid = 0
                 WHERE taxi_id = ? AND status IN ('accepted', 'arrived', 'in_progress')"
            )->execute([$taxiId]);
        }
        // Belegte Plaetze im Taxi aktualisieren
        $pdo->prepare("UPDATE taxis SET occupied = ? WHERE id = ?")->execute([$newLoad, $taxiId]);

        markArrivedAtReportedStand($pdo, $taxiId);
        $pdo->commit();
        jsonResponse(fetchTrip($pdo, $tripId));
    }

    // PATCH /api/trips/{id}/arrive - Taxi ist am Abholort
    // PATCH /api/trips/{id}/start - Passagiere sind im Taxi
    if ($method === 'PATCH' && $tripId && in_array($action, ['arrive', 'start'], true)) {
        $body = requestBody();
        $taxiId = isset($body['taxi_id']) ? (int)$body['taxi_id'] : 0;
        if (!$taxiId) {
            errorResponse('taxi_id fehlt.');
        }

        $fromStatus = $action === 'arrive' ? 'accepted' : 'arrived';
        $toStatus = $action === 'arrive' ? 'arrived' : 'in_progress';
        $timeColumn = $action === 'arrive' ? 'arrived_at' : 'started_at';
        $pdo->beginTransaction();
        $taxiStmt = $pdo->prepare(
            "SELECT (gps_updated_at >= NOW() - INTERVAL 120 SECOND) AS gps_fresh
             FROM taxis WHERE id = ? AND active = 1 FOR UPDATE"
        );
        $taxiStmt->execute([$taxiId]);
        $taxi = $taxiStmt->fetch();
        if (!$taxi) {
            $pdo->rollBack();
            errorResponse('Taxi nicht gefunden.', 404);
        }
        $stmt = $pdo->prepare(
            "UPDATE trips
             SET status = ?, {$timeColumn} = NOW()
             WHERE id = ? AND taxi_id = ? AND status = ?"
        );
        $stmt->execute([$toStatus, $tripId, $taxiId, $fromStatus]);
        if ($stmt->rowCount() === 0) {
            $pdo->rollBack();
            errorResponse('Fahrtstatus kann nicht geändert werden.', 409);
        }

        if ($action === 'arrive') {
            $pdo->prepare(
                "UPDATE taxis tx JOIN trips t ON t.id = ?
                 SET tx.position = t.pickup_zone, tx.position_detail = t.pickup_detail
                 WHERE tx.id = ?"
            )->execute([$tripId, $taxiId]);
        } elseif ((int)$taxi['gps_fresh'] !== 1) {
            $activeStmt = $pdo->prepare(
                "SELECT COUNT(*) FROM trips WHERE taxi_id = ? AND status IN ('accepted', 'arrived', 'in_progress')"
            );
            $activeStmt->execute([$taxiId]);
            if ((int)$activeStmt->fetchColumn() === 1) {
                $pdo->prepare('UPDATE trips SET route_estimate_valid = 1 WHERE id = ?')->execute([$tripId]);
            }
        }
        $pdo->commit();
        jsonResponse(fetchTrip($pdo, $tripId));
    }

    // PATCH /api/trips/{id}/release - Angenommenen Auftrag zurueckgeben (Taxi)
    if ($method === 'PATCH' && $tripId && $action === 'release') {
        $body = requestBody();
        $taxiId = isset($body['taxi_id']) ? (int)$body['taxi_id'] : 0;
        if (!$taxiId) {
            errorResponse('taxi_id fehlt.');
        }

        $stmt = $pdo->prepare(
            "UPDATE trips
             SET status = 'pending', taxi_id = NULL, accepted_at = NULL, arrived_at = NULL, overflow_warning = 0,
                 approach_start_zone = NULL, approach_start_detail = NULL, route_estimate_valid = 0,
                 driver_employee_number = NULL, driver_first_name = NULL, driver_last_name = NULL
             WHERE id = ? AND taxi_id = ? AND status IN ('accepted', 'arrived')"
        );
        $stmt->execute([$tripId, $taxiId]);
        if ($stmt->rowCount() === 0) {
            errorResponse('Auftrag kann nicht zurückgegeben werden.', 409);
        }

        $remainingLoad = refreshTaxiLoad($pdo, $taxiId);
        jsonResponse(['ok' => true, 'remaining_load' => $remainingLoad]);
    }

    // PATCH /api/trips/{id}/complete - Auftrag abschliessen (Taxi)
    if ($method === 'PATCH' && $tripId && $action === 'complete') {
        $body      = requestBody();
        $taxiId    = isset($body['taxi_id']) ? (int)$body['taxi_id'] : 0;
        $newZone   = strtoupper(trim((string)($body['position'] ?? '')));
        $newDetail = strtoupper(trim((string)($body['position_detail'] ?? ''))) ?: null;
        if ($newDetail !== null && strlen($newDetail) > 20) {
            errorResponse('Standnummer darf maximal 20 Zeichen lang sein.');
        }

        if (!$taxiId) {
            errorResponse('taxi_id fehlt.');
        }

        $trip = $pdo->query(
            "SELECT * FROM trips WHERE id = {$tripId} AND taxi_id = {$taxiId} AND status = 'in_progress'"
        )->fetch();
        if (!$trip) {
            errorResponse('Auftrag nicht gefunden oder nicht zugewiesen.', 404);
        }

        $pdo->prepare(
            "UPDATE trips t JOIN taxis tx ON tx.id = t.taxi_id
             SET t.status = 'completed', t.completed_at = NOW(),
                 t.driver_employee_number = COALESCE(t.driver_employee_number, tx.driver_employee_number),
                 t.driver_first_name = COALESCE(t.driver_first_name, tx.driver_first_name),
                 t.driver_last_name = COALESCE(t.driver_last_name, tx.driver_last_name)
             WHERE t.id = ?"
        )->execute([$tripId]);

        // Standort aktualisieren und Belegung neu berechnen
        if ($newZone && in_array($newZone, validZones(), true)) {
            $pdo->prepare("UPDATE taxis SET position = ?, position_detail = ? WHERE id = ?")
                ->execute([$newZone, $newDetail, $taxiId]);
            markArrivedAtReportedStand($pdo, $taxiId);
        }

        $currentLoad = refreshTaxiLoad($pdo, $taxiId);

        jsonResponse(['ok' => true, 'remaining_load' => $currentLoad]);
    }

    // PATCH /api/trips/{id}/cancel - Auftrag stornieren
    if ($method === 'PATCH' && $tripId && $action === 'cancel') {
        $trip = $pdo->query("SELECT * FROM trips WHERE id = {$tripId}")->fetch();
        if (!$trip) {
            errorResponse('Auftrag nicht gefunden.', 404);
        }
        $stmt = $pdo->prepare(
            "UPDATE trips t LEFT JOIN taxis tx ON tx.id = t.taxi_id
             SET t.status = 'cancelled',
                 t.driver_employee_number = COALESCE(t.driver_employee_number, tx.driver_employee_number),
                 t.driver_first_name = COALESCE(t.driver_first_name, tx.driver_first_name),
                 t.driver_last_name = COALESCE(t.driver_last_name, tx.driver_last_name)
             WHERE t.id = ? AND t.status IN ('pending', 'accepted', 'arrived', 'in_progress')"
        );
        $stmt->execute([$tripId]);
        if ($stmt->rowCount() === 0) {
            errorResponse('Auftrag kann nicht storniert werden.', 409);
        }

        // Belegung des zugewiesenen Taxis anhand der Datenbank neu berechnen.
        if ($trip['taxi_id'] !== null) {
            refreshTaxiLoad($pdo, (int)$trip['taxi_id']);
        }

        jsonResponse(fetchTrip($pdo, $tripId));
    }

    errorResponse('Endpunkt nicht gefunden.', 404);
} catch (InvalidArgumentException $e) {
    errorResponse($e->getMessage(), 422);
} catch (PDOException $e) {
    if (isset($pdo) && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    error_log($e->getMessage());
    errorResponse('Datenbankfehler.', 500);
}
