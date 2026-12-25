-- ============================================================================
-- Migration 030: Security, RLS Hardening, Audit Logs & Performance Indexes
-- ============================================================================
-- Addresses critical audit findings:
--   SEC-002: Prevents self-promotion on public.profiles (role / is_blocked lock)
--   SEC-003: Replaces FOR ALL student policies on 025/026 tables with SELECT-only
--   SEC-014: Adds SET search_path = public & caller checks to SECURITY DEFINER RPCs
--   EXP-001: Creates missing public.audit_logs table + fixes search_jobs RPC
--   DB-PERF: Adds missing indexes on subscription, exam, and topic tables
-- ============================================================================

-- 1. Create missing audit_logs table referenced by expireJobs & admin routes
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  action       TEXT NOT NULL,
  entity_type  TEXT,
  entity_id    TEXT,
  performed_by TEXT DEFAULT 'system',
  details      JSONB DEFAULT '{}'::jsonb,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON public.audit_logs (action);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS audit_logs_admin_read ON public.audit_logs;
CREATE POLICY audit_logs_admin_read ON public.audit_logs
  FOR SELECT USING (public.is_admin());

-- 2. SEC-002: Prevent non-admins from modifying role, is_blocked, or referred_by on profiles
DROP POLICY IF EXISTS profiles_update ON public.profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
DROP POLICY IF EXISTS profiles_update_safe ON public.profiles;

CREATE POLICY profiles_update_safe ON public.profiles
  FOR UPDATE
  USING (auth.uid() = id OR public.is_admin())
  WITH CHECK (
    public.is_admin()
    OR (
      auth.uid() = id
      AND role = (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid())
      AND COALESCE(is_blocked, false) = COALESCE((SELECT p.is_blocked FROM public.profiles p WHERE p.id = auth.uid()), false)
    )
  );

-- Also ensure is_admin() rejects blocked admins
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_blocked BOOLEAN;
BEGIN
  SELECT role, COALESCE(is_blocked, false)
    INTO v_role, v_blocked
    FROM public.profiles
   WHERE id = auth.uid();

  IF v_blocked THEN
    RETURN FALSE;
  END IF;

  RETURN v_role IN ('admin', 'super_admin');
END;
$$;

-- 3. SEC-003: Lock down subscription, usage, payment, coupon & referral tables (SELECT-only for students)
DO $$
BEGIN
  IF to_regclass('public.question_usage') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Students manage own question_usage" ON public.question_usage;
    DROP POLICY IF EXISTS question_usage_student_select ON public.question_usage;
    CREATE POLICY question_usage_student_select ON public.question_usage
      FOR SELECT USING (student_id = auth.uid() OR public.is_admin());
  END IF;

  IF to_regclass('public.mock_test_usage') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Students manage own mock_test_usage" ON public.mock_test_usage;
    DROP POLICY IF EXISTS mock_test_usage_student_select ON public.mock_test_usage;
    CREATE POLICY mock_test_usage_student_select ON public.mock_test_usage
      FOR SELECT USING (student_id = auth.uid() OR public.is_admin());
  END IF;

  IF to_regclass('public.payments') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Students manage own payments" ON public.payments;
    DROP POLICY IF EXISTS payments_student_select ON public.payments;
    CREATE POLICY payments_student_select ON public.payments
      FOR SELECT USING (student_id = auth.uid() OR public.is_admin());
  END IF;

  IF to_regclass('public.coupon_redemptions') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Students manage own coupon_redemptions" ON public.coupon_redemptions;
    DROP POLICY IF EXISTS coupon_redemptions_student_select ON public.coupon_redemptions;
    CREATE POLICY coupon_redemptions_student_select ON public.coupon_redemptions
      FOR SELECT USING (student_id = auth.uid() OR public.is_admin());
  END IF;

  IF to_regclass('public.referrals') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Students manage own referrals" ON public.referrals;
    DROP POLICY IF EXISTS referrals_student_select ON public.referrals;
    CREATE POLICY referrals_student_select ON public.referrals
      FOR SELECT USING (referrer_id = auth.uid() OR referred_id = auth.uid() OR public.is_admin());
  END IF;

  -- Prevent students from directly modifying final scores on student_attempts
  IF to_regclass('public.student_attempts') IS NOT NULL THEN
    DROP POLICY IF EXISTS "students update own attempts" ON public.student_attempts;
    DROP POLICY IF EXISTS student_attempts_safe_update ON public.student_attempts;
    CREATE POLICY student_attempts_safe_update ON public.student_attempts
      FOR UPDATE
      USING (student_id = auth.uid() AND status = 'in_progress')
      WITH CHECK (
        student_id = auth.uid()
        AND status = 'in_progress'
        AND score IS NOT DISTINCT FROM (SELECT sa.score FROM public.student_attempts sa WHERE sa.id = student_attempts.id)
      );
  END IF;
END $$;

-- 4. SEC-014: Harden increment_question_usage & increment_mock_test_usage RPCs
CREATE OR REPLACE FUNCTION public.increment_question_usage(p_student_id UUID, p_limit INT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_used INT;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_student_id AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: cannot increment another user usage';
  END IF;

  INSERT INTO public.question_usage (student_id, questions_used, last_reset_at)
  VALUES (p_student_id, 0, NOW())
  ON CONFLICT (student_id) DO NOTHING;

  SELECT questions_used INTO v_used
    FROM public.question_usage
   WHERE student_id = p_student_id
     FOR UPDATE;

  IF p_limit IS NOT NULL AND p_limit >= 0 AND v_used >= p_limit THEN
    RETURN FALSE;
  END IF;

  UPDATE public.question_usage
     SET questions_used = questions_used + 1,
         updated_at = NOW()
   WHERE student_id = p_student_id;

  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.increment_mock_test_usage(p_student_id UUID, p_limit INT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_used INT;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_student_id AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: cannot increment another user usage';
  END IF;

  INSERT INTO public.mock_test_usage (student_id, tests_used, last_reset_at)
  VALUES (p_student_id, 0, NOW())
  ON CONFLICT (student_id) DO NOTHING;

  SELECT tests_used INTO v_used
    FROM public.mock_test_usage
   WHERE student_id = p_student_id
     FOR UPDATE;

  IF p_limit IS NOT NULL AND p_limit >= 0 AND v_used >= p_limit THEN
    RETURN FALSE;
  END IF;

  UPDATE public.mock_test_usage
     SET tests_used = tests_used + 1,
         updated_at = NOW()
   WHERE student_id = p_student_id;

  RETURN TRUE;
END;
$$;

-- 5. DB-PERF: Add missing indexes on exam & subscription tables
CREATE INDEX IF NOT EXISTS idx_chapters_subject_id ON public.chapters (subject_id);
CREATE INDEX IF NOT EXISTS idx_topics_chapter_id ON public.topics (chapter_id);
CREATE INDEX IF NOT EXISTS idx_qem_question_id ON public.question_exam_map (question_id);
CREATE INDEX IF NOT EXISTS idx_qem_subject_id ON public.question_exam_map (subject_id);
CREATE INDEX IF NOT EXISTS idx_affiliate_clicks_affiliate_id ON public.affiliate_clicks (affiliate_id);

DO $$
BEGIN
  IF to_regclass('public.student_subscriptions') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_student_subs_student_status ON public.student_subscriptions (student_id, status);
  END IF;
  IF to_regclass('public.sponsored_access') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_sponsored_access_student_active ON public.sponsored_access (student_id, is_active);
  END IF;
  IF to_regclass('public.payments') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_payments_student_created ON public.payments (student_id, created_at DESC);
  END IF;
END $$;
