-- AlmaEd v2 Database Invariants, Check Constraints, & Security Lockdown
-- Run after `prisma db push` / initial migration.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 1. Prevent double-booking a teacher across overlapping active classes
ALTER TABLE "Class" DROP CONSTRAINT IF EXISTS class_no_teacher_overlap;
ALTER TABLE "Class" ADD CONSTRAINT class_no_teacher_overlap
EXCLUDE USING gist (
  "teacherId" WITH =,
  tstzrange("scheduledAt", "scheduledAt" + make_interval(mins => "durationMinutes")) WITH &&
) WHERE (status NOT IN ('CANCELLED', 'REMOVED'));

-- 2. Unique partial index for active batch classes at the same timestamp
CREATE UNIQUE INDEX IF NOT EXISTS idx_class_batch_scheduled_active
  ON "Class" ("batchId", "scheduledAt")
  WHERE (status NOT IN ('CANCELLED', 'REMOVED'));

-- 3. Domain CHECK constraints
ALTER TABLE "ClassFeedback" DROP CONSTRAINT IF EXISTS class_feedback_stars_range;
ALTER TABLE "ClassFeedback" ADD CONSTRAINT class_feedback_stars_range CHECK (stars BETWEEN 1 AND 5);

ALTER TABLE "DoubtMessage" DROP CONSTRAINT IF EXISTS doubt_message_nonempty;
ALTER TABLE "DoubtMessage" ADD CONSTRAINT doubt_message_nonempty CHECK (body IS NOT NULL OR "imageUrl" IS NOT NULL);

ALTER TABLE "Payment" DROP CONSTRAINT IF EXISTS payment_nonnegative_amount;
ALTER TABLE "Payment" ADD CONSTRAINT payment_nonnegative_amount CHECK (amount >= 0);

ALTER TABLE "WeeklySlot" DROP CONSTRAINT IF EXISTS weekly_slot_valid_weekday;
ALTER TABLE "WeeklySlot" ADD CONSTRAINT weekly_slot_valid_weekday CHECK (weekday BETWEEN 0 AND 6);

-- Case-insensitive unique email
CREATE UNIQUE INDEX IF NOT EXISTS user_email_lower_uq ON "User" (lower(email));

-- 4. Partial indexes for hot worker sweeps & DPDP retention purge
CREATE INDEX IF NOT EXISTS idx_outbox_unpublished
  ON outbox (created_at)
  WHERE published_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_delivery_claimable
  ON delivery (channel, due_at)
  WHERE status IN ('PENDING', 'SENDING');

CREATE INDEX IF NOT EXISTS idx_transcript_purge
  ON class_transcripts ("expiresAt")
  WHERE "rawText" IS NOT NULL;

-- 5. Lock down all public tables, sequences, and functions from Supabase PostgREST (anon / authenticated).
--    Note: On Supabase managed Postgres, the built-in `postgres` role bypasses RLS; creating a custom
--    BYPASSRLS role requires superuser permissions not granted on managed Supabase.
DO $$ DECLARE t record; BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;

REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES    FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;

-- 6. Realtime private Broadcast policy for Doubt Chat
GRANT SELECT ON public.chat_member TO authenticated;

DROP POLICY IF EXISTS own_rows ON public.chat_member;
CREATE POLICY own_rows ON public.chat_member
  FOR SELECT TO authenticated
  USING ("userId" = (SELECT auth.jwt() ->> 'sub'));
