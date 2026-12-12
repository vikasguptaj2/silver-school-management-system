-- =============================================================================
-- Migration 202612130001: Application-Specific Document Management, Drafts,
-- Document Versions, Verification Workflow, Permanent Student Vault & Security
-- Safe forward-only migration preserving all existing school & student data.
-- =============================================================================

-- 1. Extend media_assets for provider immutable asset_id, folder & document tracking
DO $$
DECLARE
  v_conname text;
BEGIN
  FOR v_conname IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.media_assets'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%purpose%'
  LOOP
    EXECUTE format('ALTER TABLE public.media_assets DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;
END
$$;

ALTER TABLE public.media_assets
  ADD CONSTRAINT media_assets_purpose_chk CHECK (
    purpose IN (
      'public_website', 'gallery_image', 'teacher_photo', 'student_photo',
      'admission_document', 'student_document', 'homework_attachment', 'homework_submission',
      'report_card', 'certificate', 'notice_attachment', 'event_cover'
    )
  );

-- 2. Configurable school document rules (Admission checklist & Student Vault types)
CREATE TABLE IF NOT EXISTS public.document_requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  scope varchar(32) NOT NULL DEFAULT 'admission' CHECK (scope IN ('admission', 'student_vault')),
  document_type varchar(64) NOT NULL,
  display_label varchar(150) NOT NULL,
  description text,
  is_required boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  min_class_order integer,
  max_class_order integer,
  allowed_mime_types text[] NOT NULL DEFAULT ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
  max_bytes bigint NOT NULL DEFAULT 5242880 CHECK (max_bytes > 0 AND max_bytes <= 10485760),
  display_order integer NOT NULL DEFAULT 100,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT document_requirements_unique UNIQUE (school_id, scope, document_type)
);

-- Seed default admission document rules matching current 6-step admission workflow
INSERT INTO public.document_requirements (
  school_id, scope, document_type, display_label, description, is_required, is_active, allowed_mime_types, max_bytes, display_order
)
SELECT s.id, 'admission', v.document_type, v.display_label, v.description, v.is_required, true, v.allowed_mime_types, v.max_bytes, v.display_order
FROM public.schools s
CROSS JOIN (
  VALUES
    ('birth_certificate', 'Birth Certificate', 'Official municipality or hospital birth certificate', true, ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], 5242880::bigint, 10),
    ('student_photo', 'Student Passport Photograph', 'Recent clear colour photograph of the applicant', true, ARRAY['image/jpeg', 'image/png', 'image/webp'], 3145728::bigint, 20),
    ('previous_marksheet', 'Previous Class Marksheet', 'Latest report card or marksheet if applicable', false, ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], 5242880::bigint, 30),
    ('transfer_certificate', 'Transfer Certificate (TC)', 'Original TC from previous recognized school', false, ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], 5242880::bigint, 40),
    ('aadhaar_card', 'Student / Parent Aadhaar Card', 'Identity verification document', false, ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], 5242880::bigint, 50),
    ('supporting_document', 'Other Supporting Document', 'Additional school-approved verification record', false, ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], 5242880::bigint, 60)
) AS v(document_type, display_label, description, is_required, allowed_mime_types, max_bytes, display_order)
ON CONFLICT (school_id, scope, document_type) DO NOTHING;

-- 3. Persistent, expiring server-side Admission Drafts
CREATE TABLE IF NOT EXISTS public.admission_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  academic_session_id uuid NOT NULL,
  application_number varchar(64) NOT NULL,
  draft_token_hash varchar(128) NOT NULL,
  folder_path text NOT NULL,
  form_snapshot_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  current_step integer NOT NULL DEFAULT 1 CHECK (current_step BETWEEN 1 AND 6),
  status varchar(32) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'submitted', 'expired', 'abandoned')),
  submitted_admission_id uuid REFERENCES public.admissions(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL,
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, academic_session_id) REFERENCES public.academic_sessions(school_id, id) ON DELETE RESTRICT,
  CONSTRAINT admission_drafts_school_app_no_unique UNIQUE (school_id, application_number),
  CONSTRAINT admission_drafts_school_id_unique UNIQUE (school_id, id)
);

CREATE INDEX IF NOT EXISTS admission_drafts_status_expires_idx
  ON public.admission_drafts (school_id, status, expires_at);

-- Bind admissions & media_assets to drafts and immutable provider IDs
ALTER TABLE public.admissions
  ADD COLUMN IF NOT EXISTS draft_id uuid REFERENCES public.admission_drafts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS folder_path text;

CREATE UNIQUE INDEX IF NOT EXISTS admissions_draft_id_unique_idx
  ON public.admissions (draft_id)
  WHERE draft_id IS NOT NULL;

ALTER TABLE public.media_assets
  ADD COLUMN IF NOT EXISTS cloudinary_asset_id varchar(128),
  ADD COLUMN IF NOT EXISTS asset_folder text,
  ADD COLUMN IF NOT EXISTS document_type varchar(64),
  ADD COLUMN IF NOT EXISTS provider_version varchar(64),
  ADD COLUMN IF NOT EXISTS application_draft_id uuid REFERENCES public.admission_drafts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS technical_verified_at timestamptz;

CREATE INDEX IF NOT EXISTS media_assets_draft_idx
  ON public.media_assets (school_id, application_draft_id)
  WHERE application_draft_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS media_assets_cleanup_candidate_idx
  ON public.media_assets (school_id, status, created_at)
  WHERE owner_id IS NULL;

-- 4. Expand admission_documents verification states & add immutable document version history
DO $$
DECLARE
  v_conname text;
BEGIN
  FOR v_conname IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.admission_documents'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%verification_status%'
  LOOP
    EXECUTE format('ALTER TABLE public.admission_documents DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;
END
$$;

ALTER TABLE public.admission_documents
  ADD CONSTRAINT admission_documents_verification_status_chk CHECK (
    verification_status IN ('pending', 'verified', 'rejected', 'correction_requested')
  );

ALTER TABLE public.admission_documents
  ADD COLUMN IF NOT EXISTS current_version_number integer NOT NULL DEFAULT 1 CHECK (current_version_number >= 1),
  ADD COLUMN IF NOT EXISTS is_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS verified_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS reviewer_remarks text,
  ADD COLUMN IF NOT EXISTS replaced_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS admission_documents_admission_type_unique_idx
  ON public.admission_documents (admission_id, document_type)
  WHERE document_type <> 'supporting_document';

CREATE TABLE IF NOT EXISTS public.admission_document_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  admission_document_id uuid NOT NULL REFERENCES public.admission_documents(id) ON DELETE CASCADE,
  version_number integer NOT NULL CHECK (version_number >= 1),
  media_asset_id uuid NOT NULL REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  document_type varchar(64) NOT NULL,
  verification_status varchar(32) NOT NULL DEFAULT 'pending' CHECK (
    verification_status IN ('pending', 'verified', 'rejected', 'correction_requested', 'superseded')
  ),
  uploaded_by_context varchar(32) NOT NULL DEFAULT 'applicant' CHECK (
    uploaded_by_context IN ('applicant', 'applicant_correction', 'admin', 'legacy_backfill')
  ),
  reviewer_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  review_remarks text,
  replaced_by_version_id uuid REFERENCES public.admission_document_versions(id) ON DELETE SET NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admission_doc_versions_unique UNIQUE (admission_document_id, version_number)
);

CREATE INDEX IF NOT EXISTS admission_doc_versions_asset_idx
  ON public.admission_document_versions (media_asset_id);

-- 5. Permanent Student Document Vault (reuses verified admission media_assets cleanly)
CREATE TABLE IF NOT EXISTS public.student_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL,
  academic_session_id uuid,
  source_admission_id uuid,
  source_admission_document_id uuid REFERENCES public.admission_documents(id) ON DELETE SET NULL,
  media_asset_id uuid NOT NULL REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  document_type varchar(64) NOT NULL,
  title varchar(160) NOT NULL,
  version_number integer NOT NULL DEFAULT 1 CHECK (version_number >= 1),
  verification_status varchar(32) NOT NULL DEFAULT 'verified' CHECK (
    verification_status IN ('pending', 'verified', 'rejected')
  ),
  is_visible_to_student boolean NOT NULL DEFAULT true,
  is_visible_to_guardian boolean NOT NULL DEFAULT true,
  status varchar(32) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  verified_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_at timestamptz,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, student_id) REFERENCES public.students(school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, academic_session_id) REFERENCES public.academic_sessions(school_id, id) ON DELETE SET NULL,
  FOREIGN KEY (school_id, source_admission_id) REFERENCES public.admissions(school_id, id) ON DELETE SET NULL,
  CONSTRAINT student_documents_unique_asset UNIQUE (school_id, student_id, media_asset_id)
);

CREATE INDEX IF NOT EXISTS student_documents_student_idx
  ON public.student_documents (school_id, student_id, status, document_type);

-- 6. Safe, non-destructive backfill of existing records (Phase 8)
-- Never invent document types that were stored as 'supporting_document' previously;
-- preserve original metadata and seed v1 + vault references cleanly.
UPDATE public.media_assets ma
SET document_type = ad.document_type,
    technical_verified_at = COALESCE(ma.technical_verified_at, CASE WHEN ma.status = 'verified' THEN ma.updated_at ELSE NULL END),
    asset_folder = COALESCE(
      ma.asset_folder,
      NULLIF(regexp_replace(ma.public_id, '/[^/]+$', ''), ma.public_id)
    )
FROM public.admission_documents ad
WHERE ad.media_asset_id = ma.id
  AND (ma.document_type IS NULL OR ma.technical_verified_at IS NULL OR ma.asset_folder IS NULL);

UPDATE public.media_assets
SET technical_verified_at = COALESCE(technical_verified_at, updated_at),
    asset_folder = COALESCE(
      asset_folder,
      NULLIF(regexp_replace(public_id, '/[^/]+$', ''), public_id)
    )
WHERE status = 'verified'
  AND (technical_verified_at IS NULL OR asset_folder IS NULL);

INSERT INTO public.admission_document_versions (
  school_id, admission_document_id, version_number, media_asset_id,
  document_type, verification_status, uploaded_by_context,
  reviewer_id, reviewed_at, review_remarks, is_active, created_at
)
SELECT ad.school_id,
       ad.id,
       COALESCE(ad.current_version_number, 1),
       ad.media_asset_id,
       ad.document_type,
       ad.verification_status,
       'legacy_backfill',
       ad.verified_by,
       ad.verified_at,
       COALESCE(ad.reviewer_remarks, ad.remarks),
       true,
       ad.created_at
FROM public.admission_documents ad
ON CONFLICT (admission_document_id, version_number) DO NOTHING;

INSERT INTO public.student_documents (
  school_id, student_id, academic_session_id, source_admission_id,
  source_admission_document_id, media_asset_id, document_type, title,
  version_number, verification_status, verified_by, verified_at, created_at
)
SELECT adm.school_id,
       adm.converted_student_id,
       adm.academic_session_id,
       adm.id,
       ad.id,
       ad.media_asset_id,
       ad.document_type,
       COALESCE(req.display_label, initcap(replace(ad.document_type, '_', ' '))),
       COALESCE(ad.current_version_number, 1),
       CASE WHEN ad.verification_status IN ('verified', 'rejected') THEN ad.verification_status ELSE 'pending' END,
       ad.verified_by,
       ad.verified_at,
       ad.created_at
FROM public.admissions adm
JOIN public.admission_documents ad ON ad.admission_id = adm.id AND ad.school_id = adm.school_id
LEFT JOIN public.document_requirements req
  ON req.school_id = adm.school_id AND req.scope = 'admission' AND req.document_type = ad.document_type
WHERE adm.converted_student_id IS NOT NULL
  AND ad.verification_status <> 'rejected'
ON CONFLICT (school_id, student_id, media_asset_id) DO NOTHING;

-- 7. Row-Level Security & Least-Privilege Data API Hardening
ALTER TABLE public.document_requirements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admission_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admission_document_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_documents ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE ON
  public.document_requirements,
  public.admission_drafts,
  public.admission_document_versions,
  public.student_documents,
  public.media_assets,
  public.admission_documents
FROM anon, authenticated;

GRANT SELECT ON public.document_requirements TO anon, authenticated;
GRANT SELECT ON public.admission_drafts, public.admission_document_versions, public.student_documents TO authenticated;
GRANT ALL ON
  public.document_requirements,
  public.admission_drafts,
  public.admission_document_versions,
  public.student_documents
TO service_role;

DROP POLICY IF EXISTS document_requirements_public_read ON public.document_requirements;
CREATE POLICY document_requirements_public_read ON public.document_requirements
  FOR SELECT TO anon, authenticated
  USING (
    (is_active = true AND EXISTS (SELECT 1 FROM public.schools s WHERE s.id = school_id AND s.status = 'active'))
    OR app_security.has_permission(school_id, 'admissions.manage')
    OR app_security.has_permission(school_id, 'settings.manage')
  );

DROP POLICY IF EXISTS document_requirements_admin_manage ON public.document_requirements;
CREATE POLICY document_requirements_admin_manage ON public.document_requirements
  FOR ALL TO authenticated
  USING (
    app_security.has_permission(school_id, 'admissions.manage')
    OR app_security.has_permission(school_id, 'settings.manage')
  )
  WITH CHECK (
    app_security.has_permission(school_id, 'admissions.manage')
    OR app_security.has_permission(school_id, 'settings.manage')
  );

DROP POLICY IF EXISTS admission_drafts_admin_read ON public.admission_drafts;
CREATE POLICY admission_drafts_admin_read ON public.admission_drafts
  FOR SELECT TO authenticated
  USING (app_security.has_permission(school_id, 'admissions.manage'));

DROP POLICY IF EXISTS admission_doc_versions_admin_read ON public.admission_document_versions;
CREATE POLICY admission_doc_versions_admin_read ON public.admission_document_versions
  FOR SELECT TO authenticated
  USING (app_security.has_permission(school_id, 'admissions.manage'));

DROP POLICY IF EXISTS student_documents_read ON public.student_documents;
CREATE POLICY student_documents_read ON public.student_documents
  FOR SELECT TO authenticated
  USING (
    app_security.has_permission(school_id, 'students.read')
    OR app_security.has_permission(school_id, 'admissions.manage')
    OR (is_visible_to_student = true AND app_security.is_student_owner(school_id, student_id))
    OR (is_visible_to_guardian = true AND app_security.is_verified_guardian(school_id, student_id))
  );

-- Harden media_assets Data API policies: tighten overly broad uploaded_by / content.manage reads & prevent client-side writes
DROP POLICY IF EXISTS media_assets_auth_write ON public.media_assets;
DROP POLICY IF EXISTS media_assets_auth_read ON public.media_assets;
CREATE POLICY media_assets_auth_read ON public.media_assets
  FOR SELECT TO authenticated
  USING (
    (delivery_mode = 'public' AND status = 'verified')
    OR (purpose IN ('public_website', 'gallery_image', 'notice_attachment', 'event_cover') AND app_security.has_permission(school_id, 'content.manage'))
    OR (purpose = 'admission_document' AND app_security.has_permission(school_id, 'admissions.manage'))
    OR (purpose IN ('student_photo', 'student_document', 'certificate') AND app_security.has_permission(school_id, 'students.read'))
    OR (purpose = 'teacher_photo' AND (
      app_security.has_permission(school_id, 'teachers.manage')
      OR EXISTS (SELECT 1 FROM public.teachers t WHERE t.school_id = media_assets.school_id AND t.id = media_assets.owner_id AND t.profile_id = (SELECT auth.uid()))
    ))
    OR (purpose = 'report_card' AND app_security.has_permission(school_id, 'exams.manage'))
    OR EXISTS (
      SELECT 1 FROM public.student_documents sd
      WHERE sd.school_id = media_assets.school_id
        AND sd.media_asset_id = media_assets.id
        AND sd.status = 'active'
        AND (
          app_security.has_permission(sd.school_id, 'students.read')
          OR (sd.is_visible_to_student = true AND app_security.is_student_owner(sd.school_id, sd.student_id))
          OR (sd.is_visible_to_guardian = true AND app_security.is_verified_guardian(sd.school_id, sd.student_id))
        )
    )
  );
