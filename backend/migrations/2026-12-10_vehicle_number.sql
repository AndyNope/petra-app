-- Apply once to an existing PETRA database before deploying this version.
ALTER TABLE taxis
    ADD COLUMN vehicle_number VARCHAR(20) NULL AFTER radio_id;
