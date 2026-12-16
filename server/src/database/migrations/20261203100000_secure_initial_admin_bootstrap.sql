-- migrate:up
-- PROPOSED — NOT EXECUTED.
-- Replaces direct Bootstrap DML with one fixed SECURITY DEFINER operation.
-- Guards the Bootstrap Audit action from direct writes by generic DB roles.
-- Requires the separately provisioned obk_netops_bootstrap_fn_owner and
-- obk_netops_bootstrap roles, plus an authorized migration executor with
-- public USAGE, audit_logs ownership or TRIGGER privilege, and the temporary
-- SET path to the function owner.

DO $identity_guard$
BEGIN
  IF session_user IS DISTINCT FROM 'obk_netops_migrator'
    OR current_user IS DISTINCT FROM 'obk_netops_migrator'
    OR current_database() IS DISTINCT FROM 'neondb'
    OR current_setting('role') IS DISTINCT FROM 'none' THEN
    RAISE EXCEPTION 'Bootstrap migration requires obk_netops_migrator on neondb with role=none'
      USING ERRCODE = '42501';
  END IF;
END;
$identity_guard$;

-- Create both functions as their final owner; CREATE FUNCTION requires CREATE
-- on public. Return to the table owner to create the Audit Guard trigger.
SET LOCAL ROLE obk_netops_bootstrap_fn_owner;

CREATE FUNCTION public.guard_initial_admin_bootstrap_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.action = 'auth.initial_admin_bootstrap' THEN
      RAISE EXCEPTION 'Initial Admin Bootstrap Audit event is append-only'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.action = 'auth.initial_admin_bootstrap'
      OR NEW.action = 'auth.initial_admin_bootstrap' THEN
      RAISE EXCEPTION 'Initial Admin Bootstrap Audit event is append-only'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.action = 'auth.initial_admin_bootstrap' THEN
    IF session_user <> 'obk_netops_bootstrap'
      OR current_user <> 'obk_netops_bootstrap_fn_owner'
      OR NEW.actor_user_id IS NOT NULL
      OR NEW.actor_label IS DISTINCT FROM 'system:initial-admin-bootstrap'
      OR NEW.resource_type IS DISTINCT FROM 'user'
      OR NEW.request_id IS NOT NULL
      OR NEW.summary IS DISTINCT FROM 'Initial Admin account created.'
      OR NEW.resource_id IS NULL
      OR NOT EXISTS (
        SELECT 1
        FROM public.users AS u
        WHERE u.id = NEW.resource_id
      ) THEN
      RAISE EXCEPTION 'Initial Admin Bootstrap Audit event requires the fixed Bootstrap operation'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- Grant the trigger creator EXECUTE explicitly, independent of default ACLs.
GRANT EXECUTE ON FUNCTION public.guard_initial_admin_bootstrap_audit()
  TO obk_netops_migrator;

RESET ROLE;

-- The migration executor owns public.audit_logs and creates this table trigger.
CREATE TRIGGER audit_logs_initial_admin_bootstrap_guard
BEFORE INSERT OR UPDATE OR DELETE ON public.audit_logs
FOR EACH ROW EXECUTE FUNCTION public.guard_initial_admin_bootstrap_audit();

SET LOCAL ROLE obk_netops_bootstrap_fn_owner;

CREATE FUNCTION public.bootstrap_initial_admin(
  p_user_id pg_catalog.uuid,
  p_email pg_catalog.text,
  p_display_name pg_catalog.text,
  p_password_hash pg_catalog.text,
  p_audit_id pg_catalog.uuid
)
RETURNS pg_catalog.text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = on
AS $$
DECLARE
  v_role_id pg_catalog.uuid;
  v_role_code pg_catalog.text;
  v_role_display_name pg_catalog.text;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(2147483000, 17001);

  IF EXISTS (SELECT u.id FROM public.users AS u LIMIT 1) THEN
    RETURN 'already_completed';
  END IF;

  SELECT r.id, r.code, r.display_name
  INTO v_role_id, v_role_code, v_role_display_name
  FROM public.roles AS r
  WHERE r.code = 'admin';

  IF NOT FOUND THEN
    RETURN 'admin_role_missing';
  END IF;
  IF v_role_id <> '7c4e8e21-6e2c-4a21-9a5d-100000000001'::pg_catalog.uuid
    OR v_role_code <> 'admin'
    OR v_role_display_name <> 'Admin' THEN
    RETURN 'admin_role_mismatch';
  END IF;

  INSERT INTO public.users (id, email, display_name, role_id)
  VALUES (p_user_id, p_email, p_display_name, v_role_id);

  INSERT INTO public.user_credentials (
    user_id, password_hash, status, password_changed_at
  ) VALUES (
    p_user_id, p_password_hash, 'active', CURRENT_TIMESTAMP
  );

  INSERT INTO public.audit_logs (
    id, occurred_at, actor_user_id, actor_label, action, resource_type,
    resource_id, request_id, summary
  ) VALUES (
    p_audit_id,
    CURRENT_TIMESTAMP,
    NULL,
    'system:initial-admin-bootstrap',
    'auth.initial_admin_bootstrap',
    'user',
    p_user_id,
    NULL,
    'Initial Admin account created.'
  );

  RETURN 'completed';
END;
$$;

RESET ROLE;

-- The owner-only ACL changes use the same verified temporary SET path.
SET LOCAL ROLE obk_netops_bootstrap_fn_owner;
REVOKE ALL ON FUNCTION public.guard_initial_admin_bootstrap_audit()
  FROM obk_netops_migrator;
REVOKE ALL ON FUNCTION public.guard_initial_admin_bootstrap_audit() FROM PUBLIC;
DO $guard_acl$
DECLARE
  v_unexpected_grantees pg_catalog.text;
BEGIN
  SELECT pg_catalog.string_agg(
    COALESCE(grantee.rolname, 'PUBLIC'),
    ', '
  )
  INTO v_unexpected_grantees
  FROM pg_catalog.pg_proc AS procedure
  CROSS JOIN LATERAL pg_catalog.aclexplode(
    COALESCE(
      procedure.proacl,
      pg_catalog.acldefault('f', procedure.proowner)
    )
  ) AS acl_entry
  LEFT JOIN pg_catalog.pg_roles AS grantee
    ON grantee.oid = acl_entry.grantee
  WHERE procedure.oid = pg_catalog.to_regprocedure(
    'public.guard_initial_admin_bootstrap_audit()'
  )
    AND acl_entry.privilege_type = 'EXECUTE'
    AND acl_entry.grantee <> procedure.proowner;

  IF v_unexpected_grantees IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected Audit Guard EXECUTE grants remain'
      USING ERRCODE = '42501';
  END IF;
END;
$guard_acl$;
REVOKE ALL ON FUNCTION public.bootstrap_initial_admin(
  pg_catalog.uuid, pg_catalog.text, pg_catalog.text, pg_catalog.text, pg_catalog.uuid
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bootstrap_initial_admin(
  pg_catalog.uuid, pg_catalog.text, pg_catalog.text, pg_catalog.text, pg_catalog.uuid
) TO obk_netops_bootstrap;
RESET ROLE;

-- migrate:down
-- Forward-only security change. Do not restore direct Bootstrap DML grants.
DO $migration$
BEGIN
  RAISE EXCEPTION 'Initial Admin Bootstrap hardening is forward-only; use a separately reviewed forward migration for recovery';
END
$migration$;
