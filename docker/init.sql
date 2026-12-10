-- Petra Airport Taxi Dispatch System
-- Database schema for ZRH apron positions

SET NAMES utf8mb4;
SET time_zone = '+01:00';

CREATE TABLE IF NOT EXISTS taxis (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    radio_id    VARCHAR(20) NULL COMMENT 'Optionale Funknummer',
    vehicle_number VARCHAR(20) NULL UNIQUE COMMENT 'Fahrzeugnummer',
    driver_employee_number VARCHAR(32) NULL,
    driver_first_name VARCHAR(60) NULL,
    driver_last_name VARCHAR(60) NULL,
    position    VARCHAR(5)  NOT NULL COMMENT 'Aktueller Standort (Platz-Buchstabe)',
    position_detail VARCHAR(20) NULL COMMENT 'Bestaetigte Standnummer, z.B. A11',
    latitude    DECIMAL(10,7) NULL,
    longitude   DECIMAL(10,7) NULL,
    gps_accuracy DECIMAL(7,2) NULL,
    gps_updated_at TIMESTAMP NULL,
    capacity    INT         NOT NULL DEFAULT 8,
    occupied    INT         NOT NULL DEFAULT 0,
    active      TINYINT(1)  NOT NULL DEFAULT 1,
    last_seen   TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    created_at  TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP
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

CREATE TABLE IF NOT EXISTS stand_positions (
    stand_id    VARCHAR(20) PRIMARY KEY,
    zone        VARCHAR(5) NOT NULL,
    latitude    DECIMAL(10,7) NOT NULL,
    longitude   DECIMAL(10,7) NOT NULL,
    accuracy_m  DECIMAL(7,2) NOT NULL,
    sample_count INT NOT NULL DEFAULT 1,
    updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS trips (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    taxi_id         INT          NULL REFERENCES taxis(id),
    pickup_zone     VARCHAR(5)   NOT NULL COMMENT 'Abholplatz (z.B. A, B, C)',
    pickup_detail   VARCHAR(20)  NULL COMMENT 'Optionale Platznummer',
    dropoff_zone    VARCHAR(5)   NOT NULL COMMENT 'Zielplatz',
    dropoff_detail  VARCHAR(20)  NULL COMMENT 'Optionale Zielnummer',
    requester_employee_number VARCHAR(32) NULL,
    requester_first_name VARCHAR(60) NULL,
    requester_last_name VARCHAR(60) NULL,
    driver_employee_number VARCHAR(32) NULL,
    driver_first_name VARCHAR(60) NULL,
    driver_last_name VARCHAR(60) NULL,
    passengers      INT          NOT NULL DEFAULT 1,
    status          ENUM(
                        'pending',
                        'accepted',
                        'arrived',
                        'in_progress',
                        'completed',
                        'cancelled'
                    ) NOT NULL DEFAULT 'pending',
    overflow_warning TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = Kapazitaet ueberschritten',
    requested_at    TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
    accepted_at     TIMESTAMP   NULL,
    arrived_at      TIMESTAMP   NULL,
    started_at      TIMESTAMP   NULL,
    approach_start_zone VARCHAR(5) NULL,
    approach_start_detail VARCHAR(20) NULL,
    route_estimate_valid TINYINT(1) NOT NULL DEFAULT 0,
    completed_at    TIMESTAMP   NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Indizes fuer haeufige Abfragen
CREATE INDEX idx_trips_status     ON trips(status);
CREATE INDEX idx_trips_taxi_id    ON trips(taxi_id);
CREATE INDEX idx_taxis_radio_id   ON taxis(radio_id);
