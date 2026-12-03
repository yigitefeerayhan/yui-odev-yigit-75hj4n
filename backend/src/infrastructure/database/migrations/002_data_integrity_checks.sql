-- 002_data_integrity_checks.sql
-- Defense-in-depth database-level CHECK constraints for normalized customer fields.

ALTER TABLE customers
    ADD CONSTRAINT chk_customers_national_id_format
        CHECK (national_id ~ '^[1-9][0-9]{10}$'),
    ADD CONSTRAINT chk_customers_email_normalized
        CHECK (email = LOWER(email) AND POSITION('@' IN email) > 1),
    ADD CONSTRAINT chk_customers_phone_e164
        CHECK (phone ~ '^\+[1-9][0-9]{9,14}$'),
    ADD CONSTRAINT chk_customers_date_order
        CHECK ((created_date AT TIME ZONE 'UTC')::date >= birth_date);
