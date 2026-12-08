-- Create contacts table
CREATE TABLE IF NOT EXISTS contacts (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL,
    message TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Create index on email for faster queries
CREATE INDEX IF NOT EXISTS idx_contacts_email ON contacts(email);

-- Create index on created_at for sorting
CREATE INDEX IF NOT EXISTS idx_contacts_created_at ON contacts(created_at DESC);

-- Free Computer Course campaign (the API also creates these on startup)
CREATE TABLE IF NOT EXISTS fc_registrations (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    phone VARCHAR(11) NOT NULL,
    location VARCHAR(120) NOT NULL,
    batch VARCHAR(20) NOT NULL,
    wants_certificate BOOLEAN NOT NULL DEFAULT FALSE,
    admission_paid BOOLEAN NOT NULL DEFAULT FALSE,
    certificate_paid BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (batch, phone)
);

CREATE TABLE IF NOT EXISTS fc_payments (
    id SERIAL PRIMARY KEY,
    registration_id INT NOT NULL REFERENCES fc_registrations(id) ON DELETE CASCADE,
    order_id VARCHAR(40) NOT NULL UNIQUE,
    sp_order_id VARCHAR(60) UNIQUE,
    covers_admission BOOLEAN NOT NULL,
    covers_certificate BOOLEAN NOT NULL,
    amount NUMERIC(10, 2) NOT NULL,
    channel VARCHAR(10) NOT NULL DEFAULT 'online',
    status VARCHAR(12) NOT NULL DEFAULT 'initiated',
    method VARCHAR(60),
    bank_trx_id VARCHAR(80),
    sp_code VARCHAR(10),
    sp_message VARCHAR(255),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    verified_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_fc_payments_registration ON fc_payments(registration_id);

CREATE TABLE IF NOT EXISTS fc_certificates (
    id SERIAL PRIMARY KEY,
    registration_id INT NOT NULL UNIQUE REFERENCES fc_registrations(id) ON DELETE CASCADE,
    certificate_no VARCHAR(30) NOT NULL UNIQUE,
    holder_name VARCHAR(100) NOT NULL,
    course_name VARCHAR(150) NOT NULL,
    completed_on DATE NOT NULL,
    issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked BOOLEAN NOT NULL DEFAULT FALSE
);

-- Added for the printed certificate template
ALTER TABLE fc_registrations ADD COLUMN IF NOT EXISTS batch_no VARCHAR(10);
ALTER TABLE fc_certificates ADD COLUMN IF NOT EXISTS course_from DATE;
ALTER TABLE fc_certificates ADD COLUMN IF NOT EXISTS batch_no VARCHAR(10);
