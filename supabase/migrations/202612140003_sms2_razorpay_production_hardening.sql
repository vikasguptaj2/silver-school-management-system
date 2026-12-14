-- =============================================================================
-- Migration 010: Production Razorpay UPI & Refund Hardening
-- =============================================================================
-- Fixes Defect A/B/D/E at schema level:
--   1. Refunds support full async Razorpay lifecycle:
--      'requested' -> 'pending' | 'confirmed' | 'failed' | 'uncertain'
--      plus environment scoping, provider payload, failure reason, and
--      unique (provider_refund_id, environment) constraint.
--   2. Fee payments track gateway fee, GST/tax, net settlement, UPI VPA & UTR/RRN.
--   3. Payment attempts track provider_payment_id and attempt-level failures
--      without prematurely closing retryable Razorpay orders.
--   4. Payment reconciliations carry environment, fee/tax breakdown, entity links,
--      and partial uniqueness to prevent duplicate open mismatch alerts.
-- =============================================================================

-- 1. payment_intents diagnostics & status extensions
ALTER TABLE public.payment_intents
  ADD COLUMN IF NOT EXISTS last_error_code varchar(64),
  ADD COLUMN IF NOT EXISTS last_error_message text,
  ADD COLUMN IF NOT EXISTS updated_by_source varchar(32);

DO $$
DECLARE
  v_conname text;
BEGIN
  FOR v_conname IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.payment_intents'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ~* '\mstatus\M'
  LOOP
    EXECUTE format('ALTER TABLE public.payment_intents DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;
END $$;

ALTER TABLE public.payment_intents
  ADD CONSTRAINT payment_intents_status_check CHECK (
    status IN (
      'created',
      'order_pending',
      'checkout_pending',
      'authorized',
      'captured',
      'posted',
      'suspense_review',
      'failed',
      'expired',
      'uncertain',
      'cancelled',
      'refunded'
    )
  );

-- 2. payment_attempts attempt-level payment & failure tracking
ALTER TABLE public.payment_attempts
  ADD COLUMN IF NOT EXISTS provider_payment_id varchar(120),
  ADD COLUMN IF NOT EXISTS failure_code varchar(64),
  ADD COLUMN IF NOT EXISTS failure_reason text,
  ADD COLUMN IF NOT EXISTS webhook_event_id varchar(200);

CREATE INDEX IF NOT EXISTS idx_payment_attempts_order_env
  ON public.payment_attempts (provider_order_id, environment);

CREATE INDEX IF NOT EXISTS idx_payment_attempts_payment_env
  ON public.payment_attempts (provider_payment_id, environment)
  WHERE provider_payment_id IS NOT NULL;

-- 3. fee_payments settlement fee/tax, UTR & UPI VPA tracking
ALTER TABLE public.fee_payments
  ADD COLUMN IF NOT EXISTS gateway_fee_paise bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gateway_tax_paise bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS net_settlement_paise bigint,
  ADD COLUMN IF NOT EXISTS utr_number varchar(120),
  ADD COLUMN IF NOT EXISTS upi_vpa varchar(150);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.fee_payments'::regclass AND conname = 'fee_payments_gateway_fee_nonneg'
  ) THEN
    ALTER TABLE public.fee_payments
      ADD CONSTRAINT fee_payments_gateway_fee_nonneg CHECK (gateway_fee_paise >= 0),
      ADD CONSTRAINT fee_payments_gateway_tax_nonneg CHECK (gateway_tax_paise >= 0),
      ADD CONSTRAINT fee_payments_net_settlement_nonneg CHECK (net_settlement_paise IS NULL OR net_settlement_paise >= 0);
  END IF;
END $$;

-- 4. refunds async lifecycle & environment scoping (Defect B)
ALTER TABLE public.refunds
  ADD COLUMN IF NOT EXISTS environment varchar(16) NOT NULL DEFAULT 'test',
  ADD COLUMN IF NOT EXISTS provider_status varchar(40),
  ADD COLUMN IF NOT EXISTS failure_reason text,
  ADD COLUMN IF NOT EXISTS provider_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS requested_at timestamptz NOT NULL DEFAULT now();

DO $$
DECLARE
  v_conname text;
BEGIN
  FOR v_conname IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.refunds'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) ~* '\mstatus\M'
        OR pg_get_constraintdef(oid) ~* '\menvironment\M'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.refunds DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;
END $$;

ALTER TABLE public.refunds
  ADD CONSTRAINT refunds_environment_check CHECK (environment IN ('test', 'live')),
  ADD CONSTRAINT refunds_status_check CHECK (
    status IN ('requested', 'pending', 'confirmed', 'failed', 'reversed', 'uncertain')
  );

CREATE UNIQUE INDEX IF NOT EXISTS uq_refunds_provider_refund_env
  ON public.refunds (provider_refund_id, environment)
  WHERE provider_refund_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_refunds_pending_recon
  ON public.refunds (school_id, status, requested_at)
  WHERE status IN ('requested', 'pending', 'uncertain');

-- 5. payment_webhook_events diagnostics
ALTER TABLE public.payment_webhook_events
  ADD COLUMN IF NOT EXISTS quarantine_reason text,
  ADD COLUMN IF NOT EXISTS details_json jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_webhook_events_state
  ON public.payment_webhook_events (provider, environment, processing_state, received_at DESC);

-- 6. payment_reconciliations environment, entity links & open dedup
ALTER TABLE public.payment_reconciliations
  ADD COLUMN IF NOT EXISTS environment varchar(16) NOT NULL DEFAULT 'test',
  ADD COLUMN IF NOT EXISTS gateway_tax_paise bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_id uuid REFERENCES public.fee_payments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS intent_id uuid REFERENCES public.payment_intents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS refund_id uuid REFERENCES public.refunds(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS details_json jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.payment_reconciliations'::regclass AND conname = 'payment_reconciliations_environment_check'
  ) THEN
    ALTER TABLE public.payment_reconciliations
      ADD CONSTRAINT payment_reconciliations_environment_check CHECK (environment IN ('test', 'live'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_reconciliations_open_issue
  ON public.payment_reconciliations (school_id, environment, provider_payment_id, issue_type)
  WHERE state = 'open';
