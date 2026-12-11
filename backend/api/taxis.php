<?php
declare(strict_types=1);

require_once __DIR__ . '/../config/database.php';
require_once __DIR__ . '/../config/algorithm.php';
require_once __DIR__ . '/../middleware/helpers.php';

setCorsHeaders();
handlePreflight();

$method = $_SERVER['REQUEST_METHOD'];

// POST /api/taxis - Taxi registrieren / anmelden
// GET  /api/taxis - Alle aktiven Taxis auflisten
// PATCH /api/taxis/{id}/position - Standort aktualisieren
// PATCH /api/taxis/{id}/deactivate - Taxi abmelden

$pathParts = array_values(array_filter(
    explode('/', parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH))
));

// Letztes Segment pruefen ob Aktion oder ID
$action = null;
$taxiId = null;
if (count($pathParts) >= 3) {
    $segment = $pathParts[count($pathParts) - 1];
    if (in_array($segment, ['position', 'deactivate'], true)) {
        $action = $segment;
        $taxiId = (int) $pathParts[count($pathParts) - 2];
    } elseif (is_numeric($segment)) {
        $taxiId = (int) $segment;
    } elseif ($segment === 'stands') {
        $action = 'stands';
    }
}

try {
    $pdo = db();

    if ($method === 'GET' && $action === 'stands') {
        $stmt = $pdo->query(
            "SELECT stand_id, zone, latitude, longitude, accuracy_m, sample_count, updated_at
             FROM stand_positions ORDER BY zone, stand_id"
        );
        jsonResponse($stmt->fetchAll());
    }

    if ($method === 'GET' && $taxiId === null) {
        // Alle aktiven Taxis
        $stmt = $pdo->query(
            "SELECT id, radio_id, vehicle_number, driver_employee_number, driver_first_name, driver_last_name,
                    position, position_detail, latitude, longitude, gps_accuracy, gps_updated_at,
                    capacity, occupied, last_seen
             FROM taxis WHERE active = 1 ORDER BY vehicle_number"
        );
        jsonResponse($stmt->fetchAll());
    }

    if ($method === 'POST' && $taxiId === null) {
        $body = requestBody();
        requireFields($body, [
            'vehicle_number',
            'position',
            'capacity',
            'driver_employee_number',
            'driver_first_name',
            'driver_last_name',
        ]);

        if (!is_string($body['vehicle_number']) || (isset($body['radio_id']) && !is_string($body['radio_id']))) {
            errorResponse('Fahrzeug- und Funknummer müssen Text sein.');
        }
        $vehicleNumber = trim($body['vehicle_number']);
        $radioId = isset($body['radio_id']) ? trim($body['radio_id']) : '';
        $radioId = $radioId === '' ? null : $radioId;
        $legacyTaxiId = isset($body['legacy_taxi_id']) ? (int)$body['legacy_taxi_id'] : null;
        $position = strtoupper(trim((string)$body['position']));
        $positionDetail = strtoupper(trim((string)($body['position_detail'] ?? ''))) ?: null;
        $employeeNumber = trim((string)$body['driver_employee_number']);
        $firstName = trim((string)$body['driver_first_name']);
        $lastName = trim((string)$body['driver_last_name']);
        $capacity = filter_var($body['capacity'], FILTER_VALIDATE_INT);

        if (!in_array($position, validZones(), true)) {
            errorResponse('Ungueltige Position. Erlaubt: ' . implode(', ', validZones()));
        }
        if ($positionDetail !== null && strlen($positionDetail) > 20) {
            errorResponse('Standnummer darf maximal 20 Zeichen lang sein.');
        }
        if ($radioId !== null && strlen($radioId) > 20) {
            errorResponse('Funknummer darf maximal 20 Zeichen lang sein.');
        }
        if ($vehicleNumber === '' || strlen($vehicleNumber) > 20) {
            errorResponse('Fahrzeugnummer muss zwischen 1 und 20 Zeichen lang sein.');
        }
        if ($employeeNumber === '' || strlen($employeeNumber) > 32) {
            errorResponse('Personalnummer muss zwischen 1 und 32 Zeichen lang sein.');
        }
        if ($firstName === '' || strlen($firstName) > 60 || $lastName === '' || strlen($lastName) > 60) {
            errorResponse('Vor- und Nachname müssen jeweils zwischen 1 und 60 Zeichen lang sein.');
        }
        if ($capacity === false || $capacity < 1 || $capacity > 16) {
            errorResponse('Die Kapazität muss zwischen 1 und 16 Sitzplätzen liegen.');
        }

        $pdo->beginTransaction();
        // Serialize registrations so concurrent vehicle changes cannot duplicate a driver.
        $pdo->query('SELECT id FROM taxis ORDER BY id FOR UPDATE')->fetchAll();
        $existingStmt = $pdo->prepare(
            "SELECT id, occupied, active, driver_employee_number FROM taxis WHERE vehicle_number = ? FOR UPDATE"
        );
        $existingStmt->execute([$vehicleNumber]);
        $existing = $existingStmt->fetch();
        if ($legacyTaxiId) {
            $legacyStmt = $pdo->prepare(
                "SELECT id, occupied, active, driver_employee_number FROM taxis WHERE id = ? AND vehicle_number IS NULL
                 AND driver_employee_number = ? AND active = 1 FOR UPDATE"
            );
            $legacyStmt->execute([$legacyTaxiId, $employeeNumber]);
            $legacy = $legacyStmt->fetch();
            if (!$legacy || ($existing && (int)$existing['id'] !== $legacyTaxiId)) {
                $pdo->rollBack();
                errorResponse('Die Fahrzeugnummer kann dieser Anmeldung nicht zugeordnet werden.', 409);
            }
            $existing = $legacy;
        }
        if ($existing && (int)$existing['active'] === 1 &&
            $existing['driver_employee_number'] !== $employeeNumber) {
            $pdo->rollBack();
            errorResponse('Dieses Fahrzeug ist bereits für eine andere Person angemeldet.', 409);
        }
        if ($existing && (int)$existing['occupied'] > $capacity) {
            $pdo->rollBack();
            errorResponse('Die neue Kapazität liegt unter der aktuellen Belegung.');
        }
        $previousStmt = $pdo->prepare(
            'SELECT id FROM taxis WHERE driver_employee_number = ? AND active = 1 AND id <> ?'
        );
        $previousStmt->execute([$employeeNumber, $existing ? (int)$existing['id'] : 0]);
        $previousIds = array_map('intval', $previousStmt->fetchAll(PDO::FETCH_COLUMN));
        $assignedIds = $previousIds;
        if ($existing) {
            $assignedIds[] = (int)$existing['id'];
        }
        $currentLoad = 0;
        if ($assignedIds) {
            $placeholders = implode(',', array_fill(0, count($assignedIds), '?'));
            $loadStmt = $pdo->prepare(
                "SELECT COALESCE(SUM(passengers), 0) FROM trips
                 WHERE taxi_id IN ({$placeholders}) AND status IN ('accepted', 'arrived', 'in_progress')"
            );
            $loadStmt->execute($assignedIds);
            $currentLoad = (int)$loadStmt->fetchColumn();
        }
        if ($currentLoad > $capacity) {
            $pdo->rollBack();
            errorResponse('Das neue Fahrzeug hat zu wenige Sitzplätze für die laufenden Aufträge. Bitte Kapazität erhöhen oder Aufträge zurückgeben.', 409);
        }

        if ($existing) {
            $id = $existing['id'];
            $stmt = $pdo->prepare(
                "UPDATE taxis SET radio_id = ?, vehicle_number = ?, driver_employee_number = ?,
                 driver_first_name = ?, driver_last_name = ?, position = ?, position_detail = ?,
                 latitude = NULL, longitude = NULL, gps_accuracy = NULL, gps_updated_at = NULL,
                 capacity = ?, active = 1, last_seen = NOW() WHERE id = ?"
            );
            $stmt->execute([$radioId, $vehicleNumber, $employeeNumber, $firstName, $lastName, $position, $positionDetail, $capacity, $id]);
            $pdo->prepare(
                "UPDATE trips SET route_estimate_valid = 0
                 WHERE taxi_id = ? AND status IN ('accepted', 'arrived', 'in_progress')"
            )->execute([$id]);
        } else {
            $stmt = $pdo->prepare(
                "INSERT INTO taxis (radio_id, vehicle_number, driver_employee_number, driver_first_name,
                 driver_last_name, position, position_detail, capacity, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)"
            );
            $stmt->execute([$radioId, $vehicleNumber, $employeeNumber, $firstName, $lastName, $position, $positionDetail, $capacity]);
            $id = $pdo->lastInsertId();
        }
        $transferredTrips = 0;
        if ($previousIds) {
            $placeholders = implode(',', array_fill(0, count($previousIds), '?'));
            $transferStmt = $pdo->prepare(
                "UPDATE trips SET taxi_id = ?, route_estimate_valid = 0
                 WHERE taxi_id IN ({$placeholders}) AND status IN ('accepted', 'arrived', 'in_progress')"
            );
            $transferStmt->execute(array_merge([$id], $previousIds));
            $transferredTrips = $transferStmt->rowCount();
            $deactivateStmt = $pdo->prepare(
                "UPDATE taxis SET active = 0, occupied = 0,
                 latitude = NULL, longitude = NULL, gps_accuracy = NULL, gps_updated_at = NULL
                 WHERE id IN ({$placeholders})"
            );
            $deactivateStmt->execute($previousIds);
        }
        $pdo->prepare('UPDATE taxis SET occupied = ? WHERE id = ?')->execute([$currentLoad, $id]);
        $pdo->commit();

        $taxiStmt = $pdo->prepare(
            "SELECT id, radio_id, vehicle_number, driver_employee_number, driver_first_name, driver_last_name,
                    position, position_detail, latitude, longitude, gps_accuracy, gps_updated_at,
                    capacity, occupied
             FROM taxis WHERE id = ?"
        );
        $taxiStmt->execute([$id]);
        $taxi = $taxiStmt->fetch();
        $taxi['transferred_trips'] = $transferredTrips;
        $taxi['deactivated_taxis'] = count($previousIds);
        jsonResponse($taxi, 201);
    }

    if ($method === 'PATCH' && $taxiId && $action === 'position') {
        $body = requestBody();
        $position = strtoupper(trim((string)($body['position'] ?? '')));
        $positionDetail = strtoupper(trim((string)($body['position_detail'] ?? ''))) ?: null;
        if (!in_array($position, validZones(), true)) {
            errorResponse('Ungueltige Position.');
        }
        if ($positionDetail !== null && strlen($positionDetail) > 20) {
            errorResponse('Standnummer darf maximal 20 Zeichen lang sein.');
        }

        $clearGps = ($body['clear_gps'] ?? false) === true;
        $hasLatitude = isset($body['latitude']) && is_numeric($body['latitude']);
        $hasLongitude = isset($body['longitude']) && is_numeric($body['longitude']);
        $hasAccuracy = isset($body['accuracy']) && is_numeric($body['accuracy']);
        $hasGpsFix = $hasLatitude && $hasLongitude && $hasAccuracy;
        $hasAnyGpsField = array_key_exists('latitude', $body)
            || array_key_exists('longitude', $body)
            || array_key_exists('accuracy', $body);
        if ($hasAnyGpsField && !$hasGpsFix) {
            errorResponse('GPS-Position muss Breitengrad, Längengrad und Genauigkeit enthalten.');
        }

        $latitude = $hasGpsFix ? (float)$body['latitude'] : null;
        $longitude = $hasGpsFix ? (float)$body['longitude'] : null;
        $accuracy = $hasGpsFix ? (float)$body['accuracy'] : null;
        if (
            $hasGpsFix &&
            ($latitude < -90 || $latitude > 90 || $longitude < -180 || $longitude > 180 || $accuracy <= 0 || $accuracy > 1000)
        ) {
            errorResponse('GPS-Koordinaten oder Genauigkeit sind ungültig.');
        }
        if ($hasGpsFix && !isWithinAirportGeofence($latitude, $longitude)) {
            errorResponse('Du bist ausser Reichweite. GPS wird nicht verwendet; bitte Standplatzangaben nutzen.');
        }

        $learnStand = ($body['learn_stand'] ?? false) === true;
        if ($learnStand) {
            if (!$hasGpsFix || $accuracy > 25) {
                errorResponse('Zum Lernen ist ein GPS-Fix mit höchstens 25 m Genauigkeit erforderlich.');
            }
            if (
                $positionDetail === null ||
                !preg_match('/^[A-Z][0-9]{1,3}$/', $positionDetail) ||
                substr($positionDetail, 0, 1) !== $position
            ) {
                errorResponse('Bitte eine Standnummer wie A11 passend zur gewählten Zone angeben.');
            }
        }

        $pdo->beginTransaction();
        $sets = ['position = ?', 'position_detail = ?'];
        $params = [$position, $positionDetail];
        if ($clearGps) {
            $sets[] = 'latitude = NULL';
            $sets[] = 'longitude = NULL';
            $sets[] = 'gps_accuracy = NULL';
            $sets[] = 'gps_updated_at = NULL';
        } elseif ($hasGpsFix) {
            $sets[] = 'latitude = ?';
            $sets[] = 'longitude = ?';
            $sets[] = 'gps_accuracy = ?';
            $sets[] = 'gps_updated_at = NOW()';
            array_push($params, $latitude, $longitude, $accuracy);
        }
        $params[] = $taxiId;
        $stmt = $pdo->prepare(
            'UPDATE taxis SET ' . implode(', ', $sets) . ' WHERE id = ? AND active = 1'
        );
        $stmt->execute($params);

        $taxiStmt = $pdo->prepare('SELECT active FROM taxis WHERE id = ?');
        $taxiStmt->execute([$taxiId]);
        if ((int)$taxiStmt->fetchColumn() !== 1) {
            $pdo->rollBack();
            errorResponse('Taxi nicht gefunden.', 404);
        }
        $pdo->prepare(
            "UPDATE trips SET route_estimate_valid = 0
             WHERE taxi_id = ? AND status IN ('accepted', 'arrived', 'in_progress')"
        )->execute([$taxiId]);
        markArrivedAtReportedStand($pdo, $taxiId);

        $stand = null;
        if ($learnStand) {
            $standStmt = $pdo->prepare(
                'SELECT latitude, longitude, accuracy_m, sample_count
                 FROM stand_positions WHERE stand_id = ? FOR UPDATE'
            );
            $standStmt->execute([$positionDetail]);
            $existing = $standStmt->fetch();
            if ($existing) {
                $distance = gpsDistanceMeters(
                    (float)$existing['latitude'],
                    (float)$existing['longitude'],
                    $latitude,
                    $longitude
                );
                $outlierLimit = max(50, $accuracy + (float)$existing['accuracy_m'] * 2);
                if ($distance > $outlierLimit) {
                    $pdo->rollBack();
                    errorResponse('GPS-Punkt weicht zu stark von den bisher bestätigten Standdaten ab.');
                }
            }

            $observationStmt = $pdo->prepare(
                'SELECT latitude, longitude, accuracy_m, sample_count
                 FROM stand_position_observations WHERE stand_id = ? AND taxi_id = ? FOR UPDATE'
            );
            $observationStmt->execute([$positionDetail, $taxiId]);
            $observation = $observationStmt->fetch();
            if ($observation) {
                $observationDistance = gpsDistanceMeters(
                    (float)$observation['latitude'],
                    (float)$observation['longitude'],
                    $latitude,
                    $longitude
                );
                $observationLimit = max(50, $accuracy + (float)$observation['accuracy_m'] * 2);
                if ($observationDistance > $observationLimit) {
                    $pdo->rollBack();
                    errorResponse('Messung weicht zu stark von den bisherigen Messungen dieses Taxis ab.');
                }

                $taxiSampleCount = (int)$observation['sample_count'] + 1;
                $taxiLatitude = (((float)$observation['latitude'] * (int)$observation['sample_count']) + $latitude) / $taxiSampleCount;
                $taxiLongitude = (((float)$observation['longitude'] * (int)$observation['sample_count']) + $longitude) / $taxiSampleCount;
                $taxiAccuracy = (((float)$observation['accuracy_m'] * (int)$observation['sample_count']) + $accuracy) / $taxiSampleCount;
                $saveObservation = $pdo->prepare(
                    'UPDATE stand_position_observations
                     SET latitude = ?, longitude = ?, accuracy_m = ?, sample_count = ?
                     WHERE stand_id = ? AND taxi_id = ?'
                );
                $saveObservation->execute([
                    $taxiLatitude,
                    $taxiLongitude,
                    $taxiAccuracy,
                    $taxiSampleCount,
                    $positionDetail,
                    $taxiId,
                ]);
            } else {
                $saveObservation = $pdo->prepare(
                    'INSERT INTO stand_position_observations
                        (stand_id, taxi_id, latitude, longitude, accuracy_m, sample_count)
                     VALUES (?, ?, ?, ?, ?, 1)'
                );
                $saveObservation->execute([$positionDetail, $taxiId, $latitude, $longitude, $accuracy]);
            }

            $averageStmt = $pdo->prepare(
                'SELECT AVG(latitude) AS latitude, AVG(longitude) AS longitude,
                        AVG(accuracy_m) AS accuracy_m, COUNT(*) AS sample_count
                 FROM stand_position_observations WHERE stand_id = ?'
            );
            $averageStmt->execute([$positionDetail]);
            $average = $averageStmt->fetch();
            $standLatitude = (float)$average['latitude'];
            $standLongitude = (float)$average['longitude'];
            $standAccuracy = (float)$average['accuracy_m'];
            $sampleCount = (int)$average['sample_count'];
            $saveStand = $pdo->prepare(
                'INSERT INTO stand_positions
                    (stand_id, zone, latitude, longitude, accuracy_m, sample_count)
                 VALUES (?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                    zone = VALUES(zone),
                    latitude = VALUES(latitude),
                    longitude = VALUES(longitude),
                    accuracy_m = VALUES(accuracy_m),
                    sample_count = VALUES(sample_count)'
            );
            $saveStand->execute([
                $positionDetail,
                $position,
                $standLatitude,
                $standLongitude,
                $standAccuracy,
                $sampleCount,
            ]);

            $stand = [
                'stand_id' => $positionDetail,
                'zone' => $position,
                'latitude' => $standLatitude,
                'longitude' => $standLongitude,
                'accuracy_m' => $standAccuracy,
                'sample_count' => $sampleCount,
            ];
        }

        $currentStmt = $pdo->prepare(
            'SELECT position, position_detail, latitude, longitude, gps_accuracy, gps_updated_at
             FROM taxis WHERE id = ?'
        );
        $currentStmt->execute([$taxiId]);
        $currentPosition = $currentStmt->fetch();
        $pdo->commit();
        jsonResponse(array_merge(['ok' => true], $currentPosition, ['stand' => $stand]));
    }

    if ($method === 'PATCH' && $taxiId && $action === 'deactivate') {
        $activeTrips = $pdo->prepare(
            "SELECT COUNT(*) FROM trips
             WHERE taxi_id = ? AND status IN ('accepted', 'arrived', 'in_progress')"
        );
        $activeTrips->execute([$taxiId]);
        if ((int)$activeTrips->fetchColumn() > 0) {
            errorResponse('Bitte zuerst aktive Fahrten abschliessen oder zurückgeben.', 409);
        }

        $stmt = $pdo->prepare(
            "UPDATE taxis
             SET active = 0, latitude = NULL, longitude = NULL, gps_accuracy = NULL, gps_updated_at = NULL
             WHERE id = ?"
        );
        $stmt->execute([$taxiId]);
        jsonResponse(['ok' => true]);
    }

    errorResponse('Endpunkt nicht gefunden.', 404);
} catch (InvalidArgumentException $e) {
    errorResponse($e->getMessage(), 422);
} catch (PDOException $e) {
    if (isset($pdo) && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    if ($e->getCode() === '23000') {
        errorResponse('Fahrzeugnummer ist bereits vergeben.', 409);
    }
    error_log($e->getMessage());
    errorResponse('Datenbankfehler.', 500);
}
