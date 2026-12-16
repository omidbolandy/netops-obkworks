-- migrate:up
ALTER TABLE public.connections
  ADD COLUMN verification_status text NOT NULL DEFAULT 'unverified'
  CONSTRAINT ck_connections_verification_status
  CHECK (verification_status IN ('verified', 'unverified'));

-- migrate:down
-- Forward-only verification-status change. Recovery requires a separately reviewed forward migration.
DO $migration$
BEGIN
  RAISE EXCEPTION 'Connection verification status migration is forward-only; use a separately reviewed forward migration for recovery';
END
$migration$;
