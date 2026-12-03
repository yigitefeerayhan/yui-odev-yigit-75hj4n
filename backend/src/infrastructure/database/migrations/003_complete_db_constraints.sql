-- 003_complete_db_constraints.sql
-- Complete table-wide data integrity constraints across customers, import_jobs, and import_errors.

ALTER TABLE customers
    ADD CONSTRAINT chk_customers_customer_id_trimmed
        CHECK (customer_id = BTRIM(customer_id) AND LENGTH(customer_id) >= 1),
    ADD CONSTRAINT chk_customers_first_name_trimmed
        CHECK (first_name = BTRIM(first_name) AND LENGTH(first_name) >= 2),
    ADD CONSTRAINT chk_customers_last_name_trimmed
        CHECK (last_name = BTRIM(last_name) AND LENGTH(last_name) >= 2),
    ADD CONSTRAINT chk_customers_email_no_spaces
        CHECK (email = BTRIM(email) AND email !~ '\s'),
    ADD CONSTRAINT chk_customers_birth_date_min
        CHECK (birth_date >= DATE '1900-01-01');

ALTER TABLE import_jobs
    ADD CONSTRAINT chk_import_jobs_filename_nonempty
        CHECK (LENGTH(BTRIM(original_filename)) >= 1),
    ADD CONSTRAINT chk_import_jobs_counts_consistent
        CHECK (successful_rows + failed_rows + duplicate_rows <= processed_rows),
    ADD CONSTRAINT chk_import_jobs_time_order
        CHECK (completed_at IS NULL OR started_at IS NULL OR completed_at >= started_at);

ALTER TABLE import_errors
    ADD CONSTRAINT chk_import_errors_message_nonempty
        CHECK (LENGTH(BTRIM(error_message)) >= 1),
    ADD CONSTRAINT chk_import_errors_code_nonempty
        CHECK (LENGTH(BTRIM(error_code)) >= 1);
