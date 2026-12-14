-- =============================================================================
-- Migration 011: Refund-to-Payment Environment Integrity & Historical Backfill
-- Closes the Migration 010 backfill and cross-environment referential gap:
--   1. Backfills refunds.environment from parent fee_payments.environment so
--      historical live refunds defaulted to 'test' by Migration 010 match parent.
--   2. Backfills unambiguous payment_reconciliations.environment from matching
--      fee_payments / payment_attempts without guessing ambiguous rows.
--   3. Enforces database-level (school_id, payment_id, environment) composite FK
--      from refunds -> fee_payments so test/live or cross-school mismatches fail at DB level.
-- =============================================================================

-- 1. Backfill refunds.environment strictly from parent fee_payments.environment
DO $$
DECLARE
  v_conflict_ref text;
BEGIN
  SELECT r.provider_refund_id INTO v_conflict_ref
  FROM public.refunds r
  JOIN public.fee_payments fp
    ON fp.id = r.payment_id AND fp.school_id = r.school_id
  WHERE r.provider_refund_id IS NOT NULL
    AND r.environment IS DISTINCT FROM fp.environment
    AND EXISTS (
      SELECT 1
      FROM public.refunds r2
      LEFT JOIN public.fee_payments fp2
        ON fp2.id = r2.payment_id AND fp2.school_id = r2.school_id
      WHERE r2.id <> r.id
        AND r2.provider_refund_id = r.provider_refund_id
        AND COALESCE(fp2.environment, r2.environment) = fp.environment
    )
  LIMIT 1;

  IF v_conflict_ref IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 011 blocked: duplicate provider_refund_id % detected after parent environment alignment.', v_conflict_ref;
  END IF;

  UPDATE public.refunds r
  SET environment = fp.environment,
      updated_at = now()
  FROM public.fee_payments fp
  WHERE fp.id = r.payment_id
    AND fp.school_id = r.school_id
    AND r.environment IS DISTINCT FROM fp.environment;
END $$;

-- 2. Backfill unambiguous payment_reconciliations.environment from parent payment or attempt
UPDATE public.payment_reconciliations pr
SET environment = resolved.target_env,
    updated_at = now()
FROM (
  SELECT rec.id AS recon_id,
         MIN(src.env) AS target_env
  FROM public.payment_reconciliations rec
  JOIN LATERAL (
    SELECT fp.environment AS env
    FROM public.fee_payments fp
    WHERE fp.school_id = rec.school_id
      AND fp.provider_payment_id = rec.provider_payment_id
    UNION
    SELECT pa.environment AS env
    FROM public.payment_attempts pa
    WHERE pa.school_id = rec.school_id
      AND rec.provider_order_id IS NOT NULL
      AND pa.provider_order_id = rec.provider_order_id
    UNION
    SELECT fp2.environment AS env
    FROM public.refunds rf
    JOIN public.fee_payments fp2
      ON fp2.id = rf.payment_id AND fp2.school_id = rf.school_id
    WHERE rec.refund_id IS NOT NULL
      AND rf.id = rec.refund_id
      AND rf.school_id = rec.school_id
  ) src ON true
  GROUP BY rec.id
  HAVING COUNT(DISTINCT src.env) = 1
) resolved
WHERE pr.id = resolved.recon_id
  AND pr.environment IS DISTINCT FROM resolved.target_env
  AND NOT (
    pr.state = 'open'
    AND EXISTS (
      SELECT 1
      FROM public.payment_reconciliations existing
      WHERE existing.id <> pr.id
        AND existing.school_id = pr.school_id
        AND existing.provider_payment_id = pr.provider_payment_id
        AND existing.issue_type = pr.issue_type
        AND existing.environment = resolved.target_env
        AND existing.state = 'open'
    )
  );

-- 3. Enforce composite (school_id, payment_id, environment) FK on public.refunds
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.fee_payments'::regclass
      AND conname = 'fee_payments_school_id_env_unique'
  ) THEN
    ALTER TABLE public.fee_payments
      ADD CONSTRAINT fee_payments_school_id_env_unique UNIQUE (school_id, id, environment);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.refunds'::regclass
      AND conname = 'refunds_payment_env_fk'
  ) THEN
    ALTER TABLE public.refunds
      ADD CONSTRAINT refunds_payment_env_fk
      FOREIGN KEY (school_id, payment_id, environment)
      REFERENCES public.fee_payments (school_id, id, environment)
      ON DELETE RESTRICT;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_payment_reconciliations_refund_id
  ON public.payment_reconciliations (school_id, refund_id)
  WHERE refund_id IS NOT NULL;
