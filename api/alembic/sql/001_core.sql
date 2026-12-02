-- All tax decisions are stored as versioned, nullable configuration. Nothing
-- here activates a Moroccan rate, regime, period, rounding rule, or retention term.

CREATE TABLE currencies (
    code CHAR(3) PRIMARY KEY CHECK (code = upper(code)),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    minor_unit SMALLINT CHECK (minor_unit BETWEEN 0 AND 6),
    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE companies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    legal_name TEXT NOT NULL CHECK (length(trim(legal_name)) > 0),
    country_code CHAR(2) NOT NULL CHECK (country_code = upper(country_code)),
    tax_identifier TEXT,
    functional_currency CHAR(3) NOT NULL REFERENCES currencies(code) ON UPDATE RESTRICT ON DELETE RESTRICT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by UUID
);

CREATE TABLE app_users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    password_hash TEXT,
    is_active BOOLEAN NOT NULL DEFAULT FALSE,
    mfa_secret_ciphertext BYTEA,
    mfa_enrolled_at TIMESTAMPTZ,
    failed_login_count INTEGER NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
    locked_until TIMESTAMPTZ,
    password_changed_at TIMESTAMPTZ,
    password_reset_required BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by UUID REFERENCES app_users(id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX app_users_email_ci_uq ON app_users (lower(email));
ALTER TABLE companies ADD CONSTRAINT companies_created_by_fk FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT;

CREATE TABLE company_memberships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
    role_name TEXT NOT NULL CHECK (role_name IN ('preparer', 'validator', 'daf', 'auditor', 'admin')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'revoked')),
    valid_from DATE NOT NULL DEFAULT CURRENT_DATE,
    valid_until DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by UUID REFERENCES app_users(id) ON DELETE RESTRICT,
    UNIQUE (company_id, user_id),
    CHECK (valid_until IS NULL OR valid_until >= valid_from)
);
CREATE INDEX company_memberships_user_idx ON company_memberships (user_id, status);

CREATE TABLE auth_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
    token_hash BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at TIMESTAMPTZ,
    CHECK (expires_at > created_at)
);
CREATE INDEX auth_sessions_user_expiry_idx ON auth_sessions (user_id, expires_at) WHERE revoked_at IS NULL;

CREATE TABLE fiscal_profile_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    valid_from DATE NOT NULL,
    valid_until DATE,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'retired')),
    vat_regime TEXT CHECK (vat_regime IN ('debit', 'cash_basis')),
    filing_period TEXT CHECK (filing_period IN ('monthly', 'quarterly')),
    taxable_event_policy JSONB,
    rounding_policy TEXT CHECK (rounding_policy IN ('per_line', 'per_document', 'per_period')),
    rounding_mode TEXT CHECK (rounding_mode IN ('half_up', 'half_even', 'down', 'up')),
    rounding_scale SMALLINT CHECK (rounding_scale BETWEEN 0 AND 6),
    deduction_prorata NUMERIC(9, 6) CHECK (deduction_prorata BETWEEN 0 AND 1),
    exchange_policy JSONB,
    retention_days INTEGER CHECK (retention_days > 0),
    source_reference TEXT,
    approved_by UUID REFERENCES app_users(id) ON DELETE RESTRICT,
    approved_at TIMESTAMPTZ,
    created_by UUID REFERENCES app_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (valid_until IS NULL OR valid_until >= valid_from),
    CHECK ((status = 'active') = (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE INDEX fiscal_profile_company_dates_idx ON fiscal_profile_versions (company_id, valid_from, valid_until);

CREATE TABLE vat_rate_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    jurisdiction CHAR(2) NOT NULL,
    rate_code TEXT NOT NULL CHECK (length(trim(rate_code)) > 0),
    label TEXT NOT NULL CHECK (length(trim(label)) > 0),
    rate NUMERIC(9, 6) NOT NULL CHECK (rate BETWEEN 0 AND 100),
    treatment TEXT NOT NULL CHECK (treatment IN ('standard', 'exempt', 'out_of_scope', 'reverse_charge', 'other')),
    valid_from DATE NOT NULL,
    valid_until DATE,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'retired')),
    source_reference TEXT,
    approved_by UUID REFERENCES app_users(id) ON DELETE RESTRICT,
    approved_at TIMESTAMPTZ,
    created_by UUID REFERENCES app_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (valid_until IS NULL OR valid_until >= valid_from),
    CHECK ((status = 'published') = (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
    UNIQUE (company_id, id)
);
CREATE UNIQUE INDEX vat_rate_company_code_start_uq ON vat_rate_versions (company_id, jurisdiction, rate_code, valid_from);

CREATE TABLE exchange_rates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    currency_code CHAR(3) NOT NULL REFERENCES currencies(code) ON UPDATE RESTRICT ON DELETE RESTRICT,
    effective_date DATE NOT NULL,
    rate_to_mad NUMERIC(24, 12) NOT NULL CHECK (rate_to_mad > 0),
    source_reference TEXT,
    created_by UUID REFERENCES app_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (company_id, currency_code, effective_date),
    UNIQUE (company_id, id)
);
CREATE INDEX exchange_rates_date_idx ON exchange_rates (company_id, effective_date DESC);

CREATE TABLE counterparties (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
    normalized_name TEXT NOT NULL CHECK (length(trim(normalized_name)) > 0),
    tax_identifier TEXT,
    party_kind TEXT NOT NULL CHECK (party_kind IN ('customer', 'supplier', 'both', 'other')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by UUID REFERENCES app_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (company_id, normalized_name, party_kind),
    UNIQUE (company_id, id)
);
CREATE INDEX counterparties_company_name_idx ON counterparties (company_id, normalized_name);

CREATE TABLE accounting_periods (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    created_by UUID REFERENCES app_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    closed_by UUID REFERENCES app_users(id) ON DELETE RESTRICT,
    closed_at TIMESTAMPTZ,
    CHECK (period_end >= period_start),
    CHECK ((status = 'closed') = (closed_by IS NOT NULL AND closed_at IS NOT NULL)),
    UNIQUE (company_id, period_start, period_end),
    UNIQUE (company_id, id)
);
CREATE INDEX accounting_periods_company_status_idx ON accounting_periods (company_id, status, period_start);

CREATE TABLE vat_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    period_id UUID NOT NULL,
    counterparty_id UUID,
    entry_kind TEXT NOT NULL CHECK (entry_kind IN ('collected', 'deductible', 'reversal')),
    category TEXT,
    document_date DATE NOT NULL,
    event_date DATE,
    payment_date DATE,
    invoice_number TEXT,
    currency_code CHAR(3) NOT NULL REFERENCES currencies(code) ON UPDATE RESTRICT ON DELETE RESTRICT,
    exchange_rate_id UUID,
    exchange_rate NUMERIC(24, 12) CHECK (exchange_rate IS NULL OR exchange_rate > 0),
    exchange_rate_date DATE,
    amount_ht NUMERIC(24, 6) NOT NULL,
    amount_vat NUMERIC(24, 6) NOT NULL,
    amount_ttc NUMERIC(24, 6) NOT NULL,
    amount_ht_mad NUMERIC(24, 6),
    amount_vat_mad NUMERIC(24, 6),
    amount_ttc_mad NUMERIC(24, 6),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'rejected')),
    created_by UUID NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    submitted_by UUID REFERENCES app_users(id) ON DELETE RESTRICT,
    submitted_at TIMESTAMPTZ,
    approved_by UUID REFERENCES app_users(id) ON DELETE RESTRICT,
    approved_at TIMESTAMPTZ,
    decision_reason TEXT,
    row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version > 0),
    reversal_of_entry_id UUID,
    legacy_source_key TEXT UNIQUE,
    legacy_metadata JSONB,
    CHECK (amount_ttc = amount_ht + amount_vat),
    CHECK ((entry_kind = 'reversal') = (reversal_of_entry_id IS NOT NULL)),
    CHECK ((amount_ht_mad IS NULL AND amount_vat_mad IS NULL AND amount_ttc_mad IS NULL)
        OR (amount_ht_mad IS NOT NULL AND amount_vat_mad IS NOT NULL AND amount_ttc_mad IS NOT NULL
            AND amount_ttc_mad = amount_ht_mad + amount_vat_mad)),
    CHECK ((currency_code = 'MAD' AND exchange_rate IS NULL AND exchange_rate_id IS NULL)
        OR (currency_code <> 'MAD' AND exchange_rate IS NOT NULL AND exchange_rate_date IS NOT NULL)
        OR (currency_code <> 'MAD' AND legacy_source_key IS NOT NULL AND exchange_rate IS NULL AND exchange_rate_date IS NULL)),
    CHECK ((status = 'submitted') = (submitted_by IS NOT NULL AND submitted_at IS NOT NULL)
        OR status IN ('approved', 'rejected')),
    CHECK ((status = 'approved') = (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
    FOREIGN KEY (company_id, period_id) REFERENCES accounting_periods(company_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (company_id, counterparty_id) REFERENCES counterparties(company_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (company_id, exchange_rate_id) REFERENCES exchange_rates(company_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (company_id, reversal_of_entry_id) REFERENCES vat_entries(company_id, id) ON DELETE RESTRICT,
    UNIQUE (company_id, id)
);
CREATE INDEX vat_entries_company_date_idx ON vat_entries (company_id, document_date);
CREATE INDEX vat_entries_period_status_idx ON vat_entries (company_id, period_id, status);
CREATE INDEX vat_entries_counterparty_invoice_idx ON vat_entries (company_id, counterparty_id, lower(invoice_number)) WHERE invoice_number IS NOT NULL;
CREATE INDEX vat_entries_reversal_idx ON vat_entries (company_id, reversal_of_entry_id) WHERE reversal_of_entry_id IS NOT NULL;

CREATE TABLE entry_payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    entry_id UUID NOT NULL,
    payment_date DATE NOT NULL,
    amount NUMERIC(24, 6) NOT NULL CHECK (amount > 0),
    currency_code CHAR(3) NOT NULL REFERENCES currencies(code) ON DELETE RESTRICT,
    exchange_rate_to_mad NUMERIC(24, 12) CHECK (exchange_rate_to_mad IS NULL OR exchange_rate_to_mad > 0),
    source_reference TEXT,
    recorded_by UUID NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (company_id, entry_id) REFERENCES vat_entries(company_id, id) ON DELETE RESTRICT,
    CHECK ((currency_code = 'MAD' AND exchange_rate_to_mad IS NULL)
        OR (currency_code <> 'MAD' AND exchange_rate_to_mad IS NOT NULL)),
    UNIQUE (company_id, id)
);
CREATE INDEX entry_payments_entry_date_idx ON entry_payments (company_id, entry_id, payment_date);

CREATE TABLE vat_entry_lines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    entry_id UUID NOT NULL,
    line_number INTEGER NOT NULL CHECK (line_number > 0),
    vat_rate_version_id UUID,
    rate_snapshot NUMERIC(9, 6) NOT NULL CHECK (rate_snapshot BETWEEN 0 AND 100),
    treatment_snapshot TEXT NOT NULL,
    amount_ht NUMERIC(24, 6) NOT NULL,
    amount_vat NUMERIC(24, 6) NOT NULL,
    amount_ttc NUMERIC(24, 6) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (amount_ttc = amount_ht + amount_vat),
    FOREIGN KEY (company_id, entry_id) REFERENCES vat_entries(company_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (company_id, vat_rate_version_id) REFERENCES vat_rate_versions(company_id, id) ON DELETE RESTRICT,
    UNIQUE (entry_id, line_number),
    UNIQUE (company_id, id)
);

CREATE TABLE entry_reversals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    original_entry_id UUID NOT NULL,
    reversal_entry_id UUID NOT NULL,
    reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
    created_by UUID NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (company_id, original_entry_id) REFERENCES vat_entries(company_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (company_id, reversal_entry_id) REFERENCES vat_entries(company_id, id) ON DELETE RESTRICT,
    CHECK (original_entry_id <> reversal_entry_id),
    UNIQUE (company_id, original_entry_id, reversal_entry_id)
);

CREATE TABLE documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    entry_id UUID,
    storage_key TEXT NOT NULL CHECK (storage_key !~ '(^/|\.\.|://)'),
    sha256 BYTEA NOT NULL CHECK (octet_length(sha256) = 32),
    media_type TEXT NOT NULL,
    byte_size BIGINT NOT NULL CHECK (byte_size > 0),
    scan_status TEXT NOT NULL DEFAULT 'pending' CHECK (scan_status IN ('pending', 'clean', 'quarantined', 'failed')),
    uploaded_by UUID NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (company_id, entry_id) REFERENCES vat_entries(company_id, id) ON DELETE RESTRICT,
    UNIQUE (company_id, storage_key),
    UNIQUE (company_id, id)
);
CREATE INDEX documents_entry_idx ON documents (company_id, entry_id);

CREATE TABLE bank_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    label TEXT NOT NULL,
    currency_code CHAR(3) NOT NULL REFERENCES currencies(code) ON DELETE RESTRICT,
    account_reference_ciphertext BYTEA,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by UUID REFERENCES app_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (company_id, id)
);

CREATE TABLE bank_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    bank_account_id UUID NOT NULL,
    external_reference TEXT,
    booked_at DATE NOT NULL,
    description TEXT,
    amount NUMERIC(24, 6) NOT NULL,
    currency_code CHAR(3) NOT NULL REFERENCES currencies(code) ON DELETE RESTRICT,
    import_hash BYTEA NOT NULL CHECK (octet_length(import_hash) = 32),
    imported_by UUID REFERENCES app_users(id) ON DELETE RESTRICT,
    imported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (company_id, bank_account_id) REFERENCES bank_accounts(company_id, id) ON DELETE RESTRICT,
    UNIQUE (company_id, import_hash),
    UNIQUE (company_id, id)
);
CREATE INDEX bank_transactions_date_idx ON bank_transactions (company_id, booked_at);

CREATE TABLE bank_reconciliations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    period_id UUID NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'rejected')),
    created_by UUID NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
    approved_by UUID REFERENCES app_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    approved_at TIMESTAMPTZ,
    FOREIGN KEY (company_id, period_id) REFERENCES accounting_periods(company_id, id) ON DELETE RESTRICT,
    UNIQUE (company_id, id)
);

CREATE TABLE reconciliation_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    reconciliation_id UUID NOT NULL,
    bank_transaction_id UUID NOT NULL,
    vat_entry_id UUID,
    matched_amount NUMERIC(24, 6) NOT NULL CHECK (matched_amount <> 0),
    matched_by UUID NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
    matched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (company_id, reconciliation_id) REFERENCES bank_reconciliations(company_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (company_id, bank_transaction_id) REFERENCES bank_transactions(company_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (company_id, vat_entry_id) REFERENCES vat_entries(company_id, id) ON DELETE RESTRICT,
    UNIQUE (company_id, reconciliation_id, bank_transaction_id, vat_entry_id)
);

CREATE TABLE declarations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    period_id UUID NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'exported', 'rejected')),
    calculation_version TEXT,
    snapshot JSONB,
    snapshot_sha256 BYTEA CHECK (snapshot_sha256 IS NULL OR octet_length(snapshot_sha256) = 32),
    prepared_by UUID REFERENCES app_users(id) ON DELETE RESTRICT,
    approved_by UUID REFERENCES app_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    approved_at TIMESTAMPTZ,
    exported_at TIMESTAMPTZ,
    FOREIGN KEY (company_id, period_id) REFERENCES accounting_periods(company_id, id) ON DELETE RESTRICT,
    UNIQUE (company_id, id),
    UNIQUE (company_id, period_id, id)
);

CREATE TABLE declaration_lines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    declaration_id UUID NOT NULL,
    line_code TEXT,
    label TEXT NOT NULL,
    amount NUMERIC(24, 6) NOT NULL,
    source_config JSONB,
    FOREIGN KEY (company_id, declaration_id) REFERENCES declarations(company_id, id) ON DELETE RESTRICT
);

CREATE TABLE idempotency_keys (
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    key_hash BYTEA NOT NULL CHECK (octet_length(key_hash) = 32),
    operation TEXT NOT NULL,
    request_hash BYTEA NOT NULL CHECK (octet_length(request_hash) = 32),
    response_body JSONB,
    created_by UUID NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ,
    PRIMARY KEY (company_id, key_hash)
);

CREATE TABLE async_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    job_type TEXT NOT NULL,
    payload JSONB NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
    attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    locked_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    error_code TEXT,
    created_by UUID REFERENCES app_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX async_jobs_ready_idx ON async_jobs (available_at, created_at) WHERE status = 'queued';

CREATE TABLE audit_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id UUID,
    actor_user_id UUID,
    actor_role TEXT,
    action TEXT NOT NULL,
    object_table TEXT NOT NULL,
    object_id TEXT,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    before_data JSONB,
    after_data JSONB,
    reason TEXT,
    correlation_id TEXT,
    client_address INET
);
CREATE INDEX audit_events_company_time_idx ON audit_events (company_id, occurred_at DESC);
CREATE INDEX audit_events_object_idx ON audit_events (object_table, object_id, occurred_at DESC);

CREATE FUNCTION app_current_user_id() RETURNS UUID
LANGUAGE sql STABLE PARALLEL SAFE
AS $$ SELECT NULLIF(current_setting('app.user_id', true), '')::uuid $$;

CREATE FUNCTION app_current_company_id() RETURNS UUID
LANGUAGE sql STABLE PARALLEL SAFE
AS $$ SELECT NULLIF(current_setting('app.company_id', true), '')::uuid $$;

CREATE FUNCTION app_has_company_role(target_company UUID, allowed_roles TEXT[])
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.company_memberships m
        WHERE m.company_id = target_company
          AND m.user_id = public.app_current_user_id()
          AND m.role_name = ANY (allowed_roles)
          AND m.status = 'active'
          AND m.valid_from <= CURRENT_DATE
          AND (m.valid_until IS NULL OR m.valid_until >= CURRENT_DATE)
    )
$$;

CREATE FUNCTION app_is_company_member(target_company UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
    SELECT public.app_has_company_role(target_company, ARRAY['preparer','validator','daf','auditor','admin'])
$$;

CREATE FUNCTION app_auth_lookup_user(input_email TEXT)
RETURNS TABLE (
    user_id UUID, normalized_email TEXT, password_hash TEXT, is_active BOOLEAN,
    mfa_secret_ciphertext BYTEA, mfa_enrolled_at TIMESTAMPTZ,
    failed_login_count INTEGER, locked_until TIMESTAMPTZ, password_reset_required BOOLEAN
)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
    SELECT u.id, u.email, u.password_hash, u.is_active, u.mfa_secret_ciphertext,
           u.mfa_enrolled_at, u.failed_login_count, u.locked_until, u.password_reset_required
    FROM public.app_users u WHERE lower(u.email) = lower(input_email)
$$;

CREATE FUNCTION audit_safe_json(row_data JSONB) RETURNS JSONB
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT row_data - ARRAY['password_hash','mfa_secret_ciphertext','token_hash','account_reference_ciphertext'] $$;

CREATE FUNCTION audit_row_change() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    old_row JSONB;
    new_row JSONB;
    row_id TEXT;
    company UUID;
BEGIN
    IF TG_OP <> 'INSERT' THEN old_row := public.audit_safe_json(to_jsonb(OLD)); END IF;
    IF TG_OP <> 'DELETE' THEN new_row := public.audit_safe_json(to_jsonb(NEW)); END IF;
    row_id := COALESCE(new_row->>'id', old_row->>'id');
    company := NULLIF(COALESCE(new_row->>'company_id', old_row->>'company_id'), '')::uuid;
    INSERT INTO public.audit_events (
        company_id, actor_user_id, actor_role, action, object_table, object_id,
        before_data, after_data, reason, correlation_id
    ) VALUES (
        company, public.app_current_user_id(), NULLIF(current_setting('app.actor_role', true), ''),
        TG_OP, TG_TABLE_NAME, row_id, old_row, new_row,
        NULLIF(current_setting('app.audit_reason', true), ''),
        NULLIF(current_setting('app.correlation_id', true), '')
    );
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END
$$;

CREATE FUNCTION reject_audit_mutation() RETURNS TRIGGER
LANGUAGE plpgsql
AS $$ BEGIN RAISE EXCEPTION 'audit_events is append-only'; END $$;

CREATE FUNCTION set_updated_at() RETURNS TRIGGER
LANGUAGE plpgsql
AS $$ BEGIN NEW.updated_at := clock_timestamp(); RETURN NEW; END $$;

CREATE FUNCTION require_mfa_for_sensitive_membership() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF NEW.role_name IN ('validator', 'daf', 'admin') AND NOT EXISTS (
        SELECT 1 FROM public.app_users u
        WHERE u.id = NEW.user_id AND u.mfa_enrolled_at IS NOT NULL
          AND u.mfa_secret_ciphertext IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'TOTP enrollment is required before assigning role %', NEW.role_name;
    END IF;
    RETURN NEW;
END
$$;

CREATE FUNCTION prevent_self_role_escalation() RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF current_user = 'tva_schema_owner' THEN RETURN NEW; END IF;
    NEW.created_by := public.app_current_user_id();
    IF NEW.created_by IS NULL THEN RAISE EXCEPTION 'Actor context is required'; END IF;
    IF TG_OP = 'UPDATE' AND NEW.user_id = public.app_current_user_id()
       AND NEW.role_name IS DISTINCT FROM OLD.role_name THEN
        RAISE EXCEPTION 'A user cannot change their own company role';
    END IF;
    IF TG_OP = 'INSERT' AND NEW.user_id = public.app_current_user_id() THEN
        RAISE EXCEPTION 'A user cannot grant themselves a company role';
    END IF;
    RETURN NEW;
END
$$;

CREATE FUNCTION protect_published_configuration() RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' AND OLD.status IN ('active', 'published') THEN
        RAISE EXCEPTION 'Published configuration is immutable; create a new version';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF TG_OP = 'UPDATE' AND OLD.status IN ('active', 'published') THEN
        RAISE EXCEPTION 'Published configuration is immutable; create a new version';
    END IF;
    IF NEW.status IN ('active', 'published') THEN
        IF NOT public.app_has_company_role(NEW.company_id, ARRAY['daf'])
           OR NULLIF(trim(NEW.source_reference), '') IS NULL
           OR NEW.created_by = public.app_current_user_id() THEN
            RAISE EXCEPTION 'A DAF other than the creator must publish with a validation reference';
        END IF;
        NEW.approved_by := public.app_current_user_id();
        NEW.approved_at := clock_timestamp();
    END IF;
    RETURN NEW;
END
$$;

CREATE FUNCTION protect_period_state() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF current_user <> 'tva_schema_owner' THEN
            IF NOT public.app_has_company_role(NEW.company_id, ARRAY['daf']) THEN
                RAISE EXCEPTION 'Only a DAF may create accounting periods';
            END IF;
            NEW.created_by := public.app_current_user_id();
            IF NEW.status <> 'open' THEN RAISE EXCEPTION 'New accounting periods must be open'; END IF;
        END IF;
        RETURN NEW;
    END IF;
    IF TG_OP = 'DELETE' THEN
        IF OLD.status = 'closed' THEN RAISE EXCEPTION 'Closed period cannot be deleted'; END IF;
        RAISE EXCEPTION 'Accounting periods are not physically deleted';
    END IF;
    IF OLD.status = 'closed' THEN RAISE EXCEPTION 'Closed period is immutable'; END IF;
    IF NEW.status <> OLD.status THEN
        IF NEW.status <> 'closed' THEN RAISE EXCEPTION 'Unsupported period state transition'; END IF;
        IF NOT public.app_has_company_role(NEW.company_id, ARRAY['daf']) THEN
            RAISE EXCEPTION 'Only a DAF may close a period';
        END IF;
        IF public.app_current_user_id() = OLD.created_by THEN
            RAISE EXCEPTION 'The period creator cannot close the same period';
        END IF;
        NEW.closed_by := public.app_current_user_id();
        NEW.closed_at := clock_timestamp();
    END IF;
    RETURN NEW;
END
$$;

CREATE FUNCTION protect_entry_state() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE actor UUID := public.app_current_user_id();
        period_status TEXT;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Accounting entries are never physically deleted';
    END IF;
    IF TG_OP = 'INSERT' THEN
        IF current_user <> 'tva_schema_owner' THEN
            IF actor IS NULL OR NOT public.app_has_company_role(NEW.company_id, ARRAY['preparer','validator','daf']) THEN
                RAISE EXCEPTION 'Not authorized to create an accounting entry';
            END IF;
            NEW.created_by := actor;
            IF NEW.status <> 'draft' THEN RAISE EXCEPTION 'New entries must start as draft'; END IF;
        END IF;
    ELSE
        IF OLD.status = 'approved' THEN RAISE EXCEPTION 'Approved entries are immutable; create a reversal'; END IF;
        IF (NEW.company_id, NEW.period_id, NEW.created_by) IS DISTINCT FROM (OLD.company_id, OLD.period_id, OLD.created_by) THEN
            RAISE EXCEPTION 'Entry ownership and period cannot be changed';
        END IF;
        IF NEW.status IS DISTINCT FROM OLD.status THEN
            IF OLD.status = 'draft' AND NEW.status = 'submitted' THEN
                IF actor IS NULL OR NOT public.app_has_company_role(NEW.company_id, ARRAY['preparer','validator','daf']) THEN
                    RAISE EXCEPTION 'Not authorized to submit entry';
                END IF;
                NEW.submitted_by := actor;
                NEW.submitted_at := clock_timestamp();
            ELSIF OLD.status = 'submitted' AND NEW.status IN ('approved','rejected') THEN
            IF actor IS NULL OR actor = OLD.submitted_by OR actor = OLD.created_by THEN
                RAISE EXCEPTION 'Author and submitter cannot decide their own entry';
                END IF;
                IF NOT public.app_has_company_role(NEW.company_id, ARRAY['validator','daf']) THEN
                    RAISE EXCEPTION 'Only a validator or DAF may decide an entry';
                END IF;
                NEW.decision_reason := NULLIF(trim(NEW.decision_reason), '');
                IF NEW.status = 'rejected' AND NEW.decision_reason IS NULL THEN
                    RAISE EXCEPTION 'A rejection reason is required';
                END IF;
                IF NEW.status = 'approved' THEN
                    NEW.approved_by := actor;
                    NEW.approved_at := clock_timestamp();
                END IF;
            ELSIF OLD.status = 'rejected' AND NEW.status = 'draft' THEN
                IF actor IS NULL OR NOT public.app_has_company_role(NEW.company_id, ARRAY['preparer','validator','daf']) THEN
                    RAISE EXCEPTION 'Not authorized to return rejected entry to draft';
                END IF;
                NEW.submitted_by := NULL;
                NEW.submitted_at := NULL;
                NEW.decision_reason := NULL;
            ELSE
                RAISE EXCEPTION 'Unsupported entry state transition: % -> %', OLD.status, NEW.status;
            END IF;
            IF OLD.status = 'submitted' AND
               (to_jsonb(NEW) - ARRAY['status','approved_by','approved_at','decision_reason','row_version','updated_at'])
               IS DISTINCT FROM
               (to_jsonb(OLD) - ARRAY['status','approved_by','approved_at','decision_reason','row_version','updated_at']) THEN
                RAISE EXCEPTION 'A submitted entry cannot be edited while being decided';
            END IF;
        ELSIF OLD.status = 'submitted' THEN
            RAISE EXCEPTION 'A submitted entry is locked until a decision is recorded';
        END IF;
        NEW.row_version := OLD.row_version + 1;
    END IF;

    SELECT p.status INTO period_status FROM public.accounting_periods p
      WHERE p.company_id = NEW.company_id AND p.id = NEW.period_id FOR SHARE;
    IF period_status IS DISTINCT FROM 'open' THEN RAISE EXCEPTION 'Accounting period is closed or unavailable'; END IF;
    RETURN NEW;
END
$$;

CREATE FUNCTION validate_entry_lines() RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE entry_uuid UUID;
        entry_row public.vat_entries%ROWTYPE;
        line_count BIGINT;
        total_ht NUMERIC(24,6);
        total_vat NUMERIC(24,6);
        total_ttc NUMERIC(24,6);
BEGIN
    IF TG_TABLE_NAME = 'vat_entries' THEN
        entry_uuid := COALESCE(NEW.id, OLD.id);
    ELSE
        entry_uuid := COALESCE(NEW.entry_id, OLD.entry_id);
    END IF;
    SELECT * INTO entry_row FROM public.vat_entries WHERE id = entry_uuid;
    IF NOT FOUND OR entry_row.status NOT IN ('submitted', 'approved') THEN RETURN NULL; END IF;
    SELECT count(*), COALESCE(sum(amount_ht),0), COALESCE(sum(amount_vat),0), COALESCE(sum(amount_ttc),0)
      INTO line_count, total_ht, total_vat, total_ttc
      FROM public.vat_entry_lines WHERE entry_id = entry_uuid;
    IF line_count = 0 OR (total_ht, total_vat, total_ttc) IS DISTINCT FROM
       (entry_row.amount_ht, entry_row.amount_vat, entry_row.amount_ttc) THEN
        RAISE EXCEPTION 'Entry lines must reconcile exactly to header totals';
    END IF;
    RETURN NULL;
END
$$;

CREATE FUNCTION protect_entry_line() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE entry_row public.vat_entries%ROWTYPE;
        selected_entry UUID;
BEGIN
    selected_entry := COALESCE(NEW.entry_id, OLD.entry_id);
    SELECT * INTO entry_row FROM public.vat_entries WHERE id = selected_entry FOR SHARE;
    IF NOT FOUND OR entry_row.status NOT IN ('draft','rejected') THEN
        RAISE EXCEPTION 'Lines may only be changed while an entry is draft or rejected';
    END IF;
    IF entry_row.created_by IS DISTINCT FROM public.app_current_user_id()
       AND current_user <> 'tva_schema_owner' THEN
        RAISE EXCEPTION 'Only the entry author may change its lines';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.accounting_periods p WHERE p.id = entry_row.period_id AND p.status = 'open') THEN
        RAISE EXCEPTION 'Accounting period is closed';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END
$$;

CREATE FUNCTION check_rate_version_overlap() RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id::text || ':' || NEW.jurisdiction || ':' || NEW.rate_code, 0));
    IF EXISTS (
        SELECT 1 FROM public.vat_rate_versions r
        WHERE r.company_id = NEW.company_id AND r.jurisdiction = NEW.jurisdiction
          AND r.rate_code = NEW.rate_code AND r.id <> NEW.id
          AND daterange(r.valid_from, COALESCE(r.valid_until + 1, 'infinity'::date), '[)')
              && daterange(NEW.valid_from, COALESCE(NEW.valid_until + 1, 'infinity'::date), '[)')
    ) THEN RAISE EXCEPTION 'VAT rate validity periods cannot overlap'; END IF;
    RETURN NEW;
END
$$;

CREATE FUNCTION check_fiscal_profile_overlap() RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id::text || ':fiscal-profile', 0));
    IF EXISTS (
        SELECT 1 FROM public.fiscal_profile_versions f
        WHERE f.company_id = NEW.company_id AND f.id <> NEW.id
          AND daterange(f.valid_from, COALESCE(f.valid_until + 1, 'infinity'::date), '[)')
              && daterange(NEW.valid_from, COALESCE(NEW.valid_until + 1, 'infinity'::date), '[)')
    ) THEN RAISE EXCEPTION 'Fiscal profile validity periods cannot overlap'; END IF;
    RETURN NEW;
END
$$;

CREATE FUNCTION check_reversal_link() RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE original public.vat_entries%ROWTYPE;
BEGIN
    IF NEW.reversal_of_entry_id IS NULL THEN RETURN NEW; END IF;
    SELECT * INTO original FROM public.vat_entries WHERE id = NEW.reversal_of_entry_id AND company_id = NEW.company_id;
    IF NOT FOUND OR original.status <> 'approved' THEN
        RAISE EXCEPTION 'A reversal must reference an approved entry in the same company';
    END IF;
    IF NEW.entry_kind <> 'reversal' THEN RAISE EXCEPTION 'Linked reversal must use entry_kind=reversal'; END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER app_users_updated_at BEFORE UPDATE ON app_users FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER vat_entries_updated_at BEFORE UPDATE ON vat_entries FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER membership_requires_mfa BEFORE INSERT OR UPDATE OF role_name, user_id ON company_memberships FOR EACH ROW EXECUTE FUNCTION require_mfa_for_sensitive_membership();
CREATE TRIGGER membership_no_self_escalation BEFORE INSERT OR UPDATE OF role_name, user_id ON company_memberships FOR EACH ROW EXECUTE FUNCTION prevent_self_role_escalation();
CREATE TRIGGER fiscal_profile_overlap BEFORE INSERT OR UPDATE ON fiscal_profile_versions FOR EACH ROW EXECUTE FUNCTION check_fiscal_profile_overlap();
CREATE TRIGGER vat_rate_overlap BEFORE INSERT OR UPDATE ON vat_rate_versions FOR EACH ROW EXECUTE FUNCTION check_rate_version_overlap();
CREATE TRIGGER fiscal_profile_immutable BEFORE INSERT OR UPDATE OR DELETE ON fiscal_profile_versions FOR EACH ROW EXECUTE FUNCTION protect_published_configuration();
CREATE TRIGGER vat_rate_immutable BEFORE INSERT OR UPDATE OR DELETE ON vat_rate_versions FOR EACH ROW EXECUTE FUNCTION protect_published_configuration();
CREATE TRIGGER periods_state_guard BEFORE INSERT OR UPDATE OR DELETE ON accounting_periods FOR EACH ROW EXECUTE FUNCTION protect_period_state();
CREATE TRIGGER vat_entries_state_guard BEFORE INSERT OR UPDATE OR DELETE ON vat_entries FOR EACH ROW EXECUTE FUNCTION protect_entry_state();
CREATE TRIGGER vat_entries_reversal_guard BEFORE INSERT OR UPDATE OF reversal_of_entry_id ON vat_entries FOR EACH ROW EXECUTE FUNCTION check_reversal_link();
CREATE TRIGGER vat_entry_lines_state_guard BEFORE INSERT OR UPDATE OR DELETE ON vat_entry_lines FOR EACH ROW EXECUTE FUNCTION protect_entry_line();
CREATE CONSTRAINT TRIGGER vat_entry_lines_reconcile AFTER INSERT OR UPDATE OR DELETE ON vat_entry_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_entry_lines();
CREATE CONSTRAINT TRIGGER vat_entry_header_reconcile AFTER INSERT OR UPDATE ON vat_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_entry_lines();
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_events FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_mutation();

-- Audit all mutations except audit_events itself. Sensitive authentication fields
-- are stripped by audit_safe_json before the snapshots are persisted.
DO $$
DECLARE table_name TEXT;
        company_expr TEXT;
        read_roles TEXT[];
        write_roles TEXT[];
        read_roles_sql TEXT;
        write_roles_sql TEXT;
BEGIN
    FOREACH table_name IN ARRAY ARRAY[
        'currencies','companies','app_users','company_memberships','auth_sessions',
        'fiscal_profile_versions','vat_rate_versions','exchange_rates','counterparties',
        'accounting_periods','vat_entries','entry_payments','vat_entry_lines','entry_reversals','documents',
        'bank_accounts','bank_transactions','bank_reconciliations','reconciliation_items',
        'declarations','declaration_lines','idempotency_keys','async_jobs'
    ] LOOP
        EXECUTE format('CREATE TRIGGER audit_%I AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.audit_row_change()', table_name, table_name);
    END LOOP;
END
$$;

-- RLS policy helpers. The API must set these transaction-locally only after it has
-- verified the local session and membership; client-supplied IDs must never be trusted.
DO $$
DECLARE table_name TEXT;
        company_expr TEXT;
        read_roles TEXT[];
        write_roles TEXT[];
        read_roles_sql TEXT;
        write_roles_sql TEXT;
BEGIN
    FOREACH table_name IN ARRAY ARRAY[
        'companies','company_memberships','fiscal_profile_versions','vat_rate_versions',
        'exchange_rates','counterparties','accounting_periods','vat_entries','entry_payments','vat_entry_lines',
        'entry_reversals','documents','bank_accounts','bank_transactions','bank_reconciliations',
        'reconciliation_items','declarations','declaration_lines','idempotency_keys','async_jobs'
    ] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
        company_expr := CASE WHEN table_name = 'companies' THEN 'id' ELSE 'company_id' END;
        IF table_name = 'company_memberships' THEN
            write_roles := ARRAY['admin'];
            read_roles := ARRAY['admin'];
        ELSIF table_name IN ('companies','fiscal_profile_versions','vat_rate_versions','exchange_rates') THEN
            write_roles := ARRAY['admin'];
            IF table_name IN ('fiscal_profile_versions','vat_rate_versions') THEN
                write_roles := ARRAY['admin','daf'];
            END IF;
            read_roles := ARRAY['preparer','validator','daf','auditor','admin'];
        ELSIF table_name = 'accounting_periods' THEN
            write_roles := ARRAY['daf'];
            read_roles := ARRAY['preparer','validator','daf','auditor'];
        ELSE
            write_roles := ARRAY['preparer','validator','daf'];
            read_roles := ARRAY['preparer','validator','daf','auditor'];
        END IF;
        read_roles_sql := quote_literal(read_roles::text);
        write_roles_sql := quote_literal(write_roles::text);
        EXECUTE format(
            'CREATE POLICY company_select ON public.%I FOR SELECT USING (%I = public.app_current_company_id() AND public.app_has_company_role(%I, %s))',
            table_name, company_expr, company_expr, read_roles_sql
        );
        EXECUTE format(
            'CREATE POLICY company_insert ON public.%I FOR INSERT WITH CHECK (%I = public.app_current_company_id() AND public.app_has_company_role(%I, %s))',
            table_name, company_expr, company_expr, write_roles_sql
        );
        EXECUTE format(
            'CREATE POLICY company_update ON public.%I FOR UPDATE USING (%I = public.app_current_company_id() AND public.app_has_company_role(%I, %s)) WITH CHECK (%I = public.app_current_company_id() AND public.app_has_company_role(%I, %s))',
            table_name, company_expr, company_expr, write_roles_sql, company_expr, company_expr, write_roles_sql
        );
    END LOOP;
END
$$;

ALTER TABLE app_users ENABLE ROW LEVEL SECURITY;
CREATE POLICY user_self_read ON app_users FOR SELECT USING (id = public.app_current_user_id());
ALTER TABLE auth_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY sessions_self_access ON auth_sessions USING (user_id = public.app_current_user_id()) WITH CHECK (user_id = public.app_current_user_id());
CREATE POLICY membership_self_read ON company_memberships FOR SELECT USING (user_id = public.app_current_user_id());
ALTER TABLE currencies ENABLE ROW LEVEL SECURITY;
CREATE POLICY currency_read_enabled ON currencies FOR SELECT USING (is_enabled OR public.app_has_company_role(public.app_current_company_id(), ARRAY['admin']));
CREATE POLICY currency_admin_write ON currencies FOR ALL USING (public.app_has_company_role(public.app_current_company_id(), ARRAY['admin'])) WITH CHECK (public.app_has_company_role(public.app_current_company_id(), ARRAY['admin']));
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY audit_reader_select ON audit_events FOR SELECT USING (
    current_user = 'tva_auditor'
    OR (company_id = public.app_current_company_id()
        AND public.app_has_company_role(company_id, ARRAY['validator','daf','auditor','admin']))
);

-- No DELETE grant is given to the runtime. Audit is inserted only by its trigger.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO tva_app, tva_auditor, tva_backup;
GRANT SELECT, INSERT, UPDATE ON currencies, companies, company_memberships, fiscal_profile_versions,
    vat_rate_versions, exchange_rates, counterparties, accounting_periods, vat_entries,
    entry_payments, vat_entry_lines, entry_reversals, documents, bank_accounts, bank_transactions,
    bank_reconciliations, reconciliation_items, declarations, declaration_lines,
    idempotency_keys, async_jobs, auth_sessions TO tva_app;
GRANT SELECT (id, email, is_active, mfa_enrolled_at, failed_login_count, locked_until,
    password_changed_at, password_reset_required, created_at, updated_at) ON app_users TO tva_app;
REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON audit_events FROM tva_app;
GRANT SELECT ON audit_events TO tva_app, tva_auditor;
GRANT EXECUTE ON FUNCTION app_current_user_id(), app_current_company_id(), app_has_company_role(UUID,TEXT[]), app_is_company_member(UUID), app_auth_lookup_user(TEXT) TO tva_app;
GRANT EXECUTE ON FUNCTION app_current_user_id(), app_current_company_id(), app_has_company_role(UUID,TEXT[]), app_is_company_member(UUID) TO tva_auditor;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO tva_backup;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO tva_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE tva_schema_owner IN SCHEMA public GRANT SELECT ON TABLES TO tva_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE tva_schema_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO tva_backup;
REVOKE ALL ON FUNCTION audit_row_change(), reject_audit_mutation(), set_updated_at(),
    require_mfa_for_sensitive_membership(), protect_published_configuration(),
    protect_period_state(), protect_entry_state(), protect_entry_line(), validate_entry_lines(),
    check_rate_version_overlap(), check_fiscal_profile_overlap(), check_reversal_link(),
    prevent_self_role_escalation() FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO tva_app;

