-- Back up before applying. Historical drivers cannot be reconstructed reliably.
ALTER TABLE trips
    ADD COLUMN driver_employee_number VARCHAR(32) NULL,
    ADD COLUMN driver_first_name VARCHAR(60) NULL,
    ADD COLUMN driver_last_name VARCHAR(60) NULL;

-- Active drivers are still associated with their assigned vehicles.
UPDATE trips t
JOIN taxis tx ON tx.id = t.taxi_id
SET t.driver_employee_number = tx.driver_employee_number,
    t.driver_first_name = tx.driver_first_name,
    t.driver_last_name = tx.driver_last_name
WHERE t.status IN ('accepted', 'arrived', 'in_progress');
