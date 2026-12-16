-- migrate:up
-- PROPOSED — NOT EXECUTED.
-- CR-004 post-freeze forward-only security change.
-- Required dbmate session: session_user/current_user are obk_netops_migrator,
-- which is the existing function owner and has effective public USAGE/CREATE.

CREATE OR REPLACE FUNCTION public.lock_credential_parent_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = on
AS $$
DECLARE
  v_user_id pg_catalog.uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    v_user_id := OLD.user_id;
    PERFORM u.id
    FROM public.users AS u
    WHERE u.id = v_user_id
    FOR UPDATE;
  END IF;
  IF TG_OP <> 'DELETE' AND (TG_OP = 'INSERT' OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    PERFORM u.id
    FROM public.users AS u
    WHERE u.id = NEW.user_id
    FOR UPDATE;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.lock_credential_parent_user()
  OWNER TO obk_netops_credential_lock_owner;

-- Ownership transfer does not change current_user. Use the temporary SET-only
-- membership for the owner-only function ACL revoke, then restore the migrator
-- identity before dbmate writes schema_migrations in this transaction.
SET LOCAL ROLE obk_netops_credential_lock_owner;
REVOKE ALL ON FUNCTION public.lock_credential_parent_user() FROM PUBLIC;
RESET ROLE;

-- migrate:down
-- Forward-only security hardening. Do not restore the invoker-privilege implementation;
-- recovery requires a separately reviewed forward migration.
DO $migration$
BEGIN
  RAISE EXCEPTION 'CR-004 is forward-only; use a separately reviewed forward migration for recovery';
END
$migration$;
