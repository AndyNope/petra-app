-- Apply once to an existing PETRA database before deploying this version.
ALTER TABLE taxis
    ADD COLUMN driver_employee_number VARCHAR(32) NULL AFTER radio_id,
    ADD COLUMN driver_first_name VARCHAR(60) NULL AFTER driver_employee_number,
    ADD COLUMN driver_last_name VARCHAR(60) NULL AFTER driver_first_name,
    ADD COLUMN position_detail VARCHAR(20) NULL AFTER position,
    ADD COLUMN latitude DECIMAL(10,7) NULL AFTER position_detail,
    ADD COLUMN longitude DECIMAL(10,7) NULL AFTER latitude,
    ADD COLUMN gps_accuracy DECIMAL(7,2) NULL AFTER longitude,
    ADD COLUMN gps_updated_at TIMESTAMP NULL AFTER gps_accuracy;

CREATE TABLE IF NOT EXISTS stand_positions (
    stand_id    VARCHAR(20) PRIMARY KEY,
    zone        VARCHAR(5) NOT NULL,
    latitude    DECIMAL(10,7) NOT NULL,
    longitude   DECIMAL(10,7) NOT NULL,
    accuracy_m  DECIMAL(7,2) NOT NULL,
    sample_count INT NOT NULL DEFAULT 1,
    updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS stand_position_observations (
    stand_id    VARCHAR(20) NOT NULL,
    taxi_id     INT NOT NULL,
    latitude    DECIMAL(10,7) NOT NULL,
    longitude   DECIMAL(10,7) NOT NULL,
    accuracy_m  DECIMAL(7,2) NOT NULL,
    sample_count INT NOT NULL DEFAULT 1,
    updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (stand_id, taxi_id),
    CONSTRAINT fk_stand_observations_taxi
        FOREIGN KEY (taxi_id) REFERENCES taxis(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE trips
    ADD COLUMN requester_employee_number VARCHAR(32) NULL AFTER dropoff_detail,
    ADD COLUMN requester_first_name VARCHAR(60) NULL AFTER requester_employee_number,
    ADD COLUMN requester_last_name VARCHAR(60) NULL AFTER requester_first_name,
    ADD COLUMN arrived_at TIMESTAMP NULL AFTER accepted_at,
    ADD COLUMN started_at TIMESTAMP NULL AFTER arrived_at,
    MODIFY COLUMN status ENUM(
        'pending',
        'accepted',
        'arrived',
        'in_progress',
        'completed',
        'cancelled'
    ) NOT NULL DEFAULT 'pending';
