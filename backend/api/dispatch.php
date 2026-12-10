<?php
declare(strict_types=1);

require_once __DIR__ . '/../config/database.php';
require_once __DIR__ . '/../middleware/helpers.php';

setCorsHeaders();
handlePreflight();

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    errorResponse('Nur GET erlaubt.', 405);
}

try {
    $pdo = db();

    // Taxi-Uebersicht
    $taxis = $pdo->query(
        "SELECT id, radio_id, vehicle_number, driver_employee_number, driver_first_name, driver_last_name,
                position, position_detail, latitude, longitude, gps_accuracy, gps_updated_at,
                (gps_updated_at >= NOW() - INTERVAL 120 SECOND) AS gps_fresh,
                capacity, occupied, last_seen,
                TIMESTAMPDIFF(SECOND, last_seen, NOW()) AS seconds_since_seen,
                (capacity - occupied) AS free_seats
         FROM taxis WHERE active = 1 ORDER BY last_seen DESC, vehicle_number"
    )->fetchAll();

    // Auftraege nach Status
    $counts = $pdo->query(
        "SELECT status, COUNT(*) AS total, SUM(passengers) AS passengers
         FROM trips
         WHERE DATE(requested_at) = CURDATE()
         GROUP BY status"
    )->fetchAll();

    $statusMap = [];
    foreach ($counts as $row) {
        $statusMap[$row['status']] = [
            'total'      => (int)$row['total'],
            'passengers' => (int)$row['passengers'],
        ];
    }

    // Letzte 50 abgeschlossene Auftraege
    $recent = $pdo->query(
        "        SELECT t.id, t.requester_employee_number, t.requester_first_name, t.requester_last_name,
               t.pickup_zone, t.pickup_detail, t.dropoff_zone, t.dropoff_detail,
                t.passengers, t.status, t.overflow_warning,
                t.requested_at, t.accepted_at, t.completed_at,
               tx.radio_id AS taxi_radio_id, tx.vehicle_number AS taxi_vehicle_number,
               t.driver_employee_number, t.driver_first_name, t.driver_last_name
         FROM trips t
         LEFT JOIN taxis tx ON tx.id = t.taxi_id
         ORDER BY t.requested_at DESC
         LIMIT 50"
    )->fetchAll();

    // Offene Auftraege mit Zuweisung
    $open = $pdo->query(
        "        SELECT t.id, t.requester_employee_number, t.requester_first_name, t.requester_last_name,
               t.pickup_zone, t.pickup_detail, t.dropoff_zone, t.dropoff_detail,
                t.passengers, t.status, t.overflow_warning, t.requested_at,
                t.accepted_at, t.arrived_at, t.started_at, t.taxi_id,
                t.approach_start_zone, t.approach_start_detail, t.route_estimate_valid,
                TIMESTAMPDIFF(SECOND, t.requested_at, NOW()) AS waiting_seconds,
                TIMESTAMPDIFF(SECOND, t.accepted_at, NOW()) AS accepted_seconds,
                TIMESTAMPDIFF(SECOND, t.started_at, NOW()) AS started_seconds,
               tx.radio_id AS taxi_radio_id, tx.vehicle_number AS taxi_vehicle_number,
               COALESCE(t.driver_employee_number, tx.driver_employee_number) AS driver_employee_number,
               COALESCE(t.driver_first_name, tx.driver_first_name) AS driver_first_name,
               COALESCE(t.driver_last_name, tx.driver_last_name) AS driver_last_name
         FROM trips t
         LEFT JOIN taxis tx ON tx.id = t.taxi_id
         WHERE t.status IN ('pending','accepted','arrived','in_progress')
         ORDER BY t.requested_at ASC"
    )->fetchAll();

    jsonResponse([
        'taxis'      => $taxis,
        'stats'      => $statusMap,
        'open_trips' => $open,
        'recent'     => $recent,
    ]);
} catch (PDOException $e) {
    error_log($e->getMessage());
    errorResponse('Datenbankfehler.', 500);
}
