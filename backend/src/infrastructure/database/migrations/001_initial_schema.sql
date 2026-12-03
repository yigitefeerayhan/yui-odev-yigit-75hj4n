-- 001_initial_schema.sql
-- High-Volume Customer CSV Ingestion & Background Processing Schema

CREATE TABLE IF NOT EXISTS import_jobs (
    id                  UUID PRIMARY KEY,
    original_filename   VARCHAR(255) NOT NULL,
    stored_filename     VARCHAR(255) NOT NULL,
    file_size_bytes     BIGINT NOT NULL CHECK (file_size_bytes >= 0),
    mime_type           VARCHAR(100) NOT NULL DEFAULT 'text/csv',
    status              VARCHAR(32) NOT NULL DEFAULT 'PENDING'
                        CHECK (status IN ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'PARTIALLY_COMPLETED')),
    total_rows          BIGINT NOT NULL DEFAULT 0 CHECK (total_rows >= 0),
    processed_rows      BIGINT NOT NULL DEFAULT 0 CHECK (processed_rows >= 0),
    successful_rows     BIGINT NOT NULL DEFAULT 0 CHECK (successful_rows >= 0),
    failed_rows         BIGINT NOT NULL DEFAULT 0 CHECK (failed_rows >= 0),
    duplicate_rows      BIGINT NOT NULL DEFAULT 0 CHECK (duplicate_rows >= 0),
    error_summary       TEXT,
    worker_id           VARCHAR(128),
    heartbeat_at        TIMESTAMPTZ,
    uploaded_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at          TIMESTAMPTZ,
    completed_at        TIMESTAMPTZ,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Partial index for ultra-fast atomic queue claiming (FOR UPDATE SKIP LOCKED)
CREATE INDEX IF NOT EXISTS idx_import_jobs_pending_queue
    ON import_jobs (uploaded_at ASC)
    WHERE status = 'PENDING';

-- Index for stale worker detection
CREATE INDEX IF NOT EXISTS idx_import_jobs_processing_heartbeat
    ON import_jobs (heartbeat_at ASC)
    WHERE status = 'PROCESSING';

-- Indexes for historical job listing & status filtering
CREATE INDEX IF NOT EXISTS idx_import_jobs_uploaded_at
    ON import_jobs (uploaded_at DESC);

CREATE INDEX IF NOT EXISTS idx_import_jobs_status_uploaded
    ON import_jobs (status, uploaded_at DESC);


CREATE TABLE IF NOT EXISTS customers (
    id                  BIGSERIAL PRIMARY KEY,
    customer_id         VARCHAR(64) NOT NULL,
    first_name          VARCHAR(100) NOT NULL,
    last_name           VARCHAR(100) NOT NULL,
    national_id         CHAR(11) NOT NULL,
    email               VARCHAR(255) NOT NULL,
    phone               VARCHAR(32) NOT NULL,
    birth_date          DATE NOT NULL,
    created_date        TIMESTAMPTZ NOT NULL,
    source_job_id       UUID NOT NULL REFERENCES import_jobs(id) ON DELETE RESTRICT,
    imported_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_customers_customer_id UNIQUE (customer_id),
    CONSTRAINT uq_customers_national_id UNIQUE (national_id),
    CONSTRAINT uq_customers_email UNIQUE (email)
);

CREATE INDEX IF NOT EXISTS idx_customers_source_job_id
    ON customers (source_job_id);

CREATE INDEX IF NOT EXISTS idx_customers_imported_at
    ON customers (imported_at DESC);


CREATE TABLE IF NOT EXISTS import_errors (
    id                  BIGSERIAL PRIMARY KEY,
    job_id              UUID NOT NULL REFERENCES import_jobs(id) ON DELETE CASCADE,
    row_number          BIGINT NOT NULL CHECK (row_number > 0),
    error_type          VARCHAR(32) NOT NULL CHECK (error_type IN ('VALIDATION', 'DUPLICATE', 'SYSTEM')),
    error_code          VARCHAR(64) NOT NULL,
    error_message       TEXT NOT NULL,
    raw_data            JSONB,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Composite index for ordered pagination & keyset-based streaming CSV error export
CREATE INDEX IF NOT EXISTS idx_import_errors_job_row
    ON import_errors (job_id, row_number ASC, id ASC);

-- Composite index for filtering error reports by category (VALIDATION vs DUPLICATE)
CREATE INDEX IF NOT EXISTS idx_import_errors_job_type_row
    ON import_errors (job_id, error_type, row_number ASC, id ASC);
