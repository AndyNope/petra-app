-- Back up first. Resolve duplicate non-empty vehicle numbers before applying.
-- Existing NULL vehicle numbers remain NULL until their drivers register again.
ALTER TABLE taxis
    MODIFY COLUMN radio_id VARCHAR(20) NULL,
    DROP INDEX radio_id,
    ADD UNIQUE INDEX idx_taxis_vehicle_number (vehicle_number);

ALTER TABLE trips
    ADD COLUMN approach_start_zone VARCHAR(5) NULL,
    ADD COLUMN approach_start_detail VARCHAR(20) NULL,
    ADD COLUMN route_estimate_valid TINYINT(1) NOT NULL DEFAULT 0;
