-- migrate:up

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE sites (
  id uuid PRIMARY KEY,
  code text NOT NULL CONSTRAINT uq_sites_code UNIQUE,
  display_name text NOT NULL,
  address text,
  timezone text,
  site_type text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE device_types (
  id uuid PRIMARY KEY,
  code text NOT NULL CONSTRAINT uq_device_types_code UNIQUE,
  display_name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE roles (
  id uuid PRIMARY KEY,
  code text NOT NULL CONSTRAINT uq_roles_code UNIQUE,
  display_name text NOT NULL
);

CREATE TABLE devices (
  id uuid PRIMARY KEY,
  site_id uuid NOT NULL,
  device_type_id uuid NOT NULL,
  name text NOT NULL,
  hostname text,
  manufacturer text,
  model text,
  serial_number text,
  status text NOT NULL CONSTRAINT ck_devices_status CHECK (status IN ('active', 'inactive', 'maintenance')),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_devices_site_id UNIQUE (site_id, id),
  CONSTRAINT fk_devices_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_devices_device_type FOREIGN KEY (device_type_id) REFERENCES device_types (id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE interfaces (
  id uuid PRIMARY KEY,
  site_id uuid NOT NULL,
  device_id uuid NOT NULL,
  name text NOT NULL,
  administrative_status text NOT NULL CONSTRAINT ck_interfaces_administrative_status CHECK (administrative_status IN ('enabled', 'disabled')),
  vlan_mode text CONSTRAINT ck_interfaces_vlan_mode CHECK (vlan_mode IS NULL OR vlan_mode IN ('access', 'trunk')),
  mac_address macaddr,
  description text,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_interfaces_site_id UNIQUE (site_id, id),
  CONSTRAINT fk_interfaces_site_device FOREIGN KEY (site_id, device_id) REFERENCES devices (site_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE connections (
  id uuid PRIMARY KEY,
  connection_type text NOT NULL CONSTRAINT ck_connections_type CHECK (connection_type IN ('physical', 'logical')),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at timestamptz,
  description text
);

CREATE TABLE connection_endpoints (
  connection_id uuid NOT NULL,
  endpoint_role text NOT NULL CONSTRAINT ck_connection_endpoints_role CHECK (endpoint_role IN ('A', 'B')),
  interface_id uuid NOT NULL,
  CONSTRAINT pk_connection_endpoints PRIMARY KEY (connection_id, endpoint_role),
  CONSTRAINT fk_connection_endpoints_connection FOREIGN KEY (connection_id) REFERENCES connections (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_connection_endpoints_interface FOREIGN KEY (interface_id) REFERENCES interfaces (id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE active_physical_connection_claims (
  connection_id uuid NOT NULL,
  endpoint_role text NOT NULL,
  interface_id uuid NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_active_physical_connection_claims PRIMARY KEY (connection_id, endpoint_role),
  CONSTRAINT fk_physical_claim_endpoint FOREIGN KEY (connection_id, endpoint_role) REFERENCES connection_endpoints (connection_id, endpoint_role) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_physical_claim_interface FOREIGN KEY (interface_id) REFERENCES interfaces (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT uq_active_physical_claim_interface UNIQUE (interface_id)
);

CREATE TABLE racks (
  id uuid PRIMARY KEY,
  site_id uuid NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  capacity_units integer NOT NULL,
  location text,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_racks_site_id UNIQUE (site_id, id),
  CONSTRAINT fk_racks_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE rack_placements (
  id uuid PRIMARY KEY,
  site_id uuid NOT NULL,
  rack_id uuid NOT NULL,
  device_id uuid NOT NULL,
  start_unit integer NOT NULL CONSTRAINT ck_rack_placements_start_unit CHECK (start_unit >= 1),
  end_unit integer NOT NULL CONSTRAINT ck_rack_placements_end_unit CHECK (end_unit >= start_unit),
  occupied_from timestamptz NOT NULL,
  occupied_to timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT ck_rack_placements_occupied_interval CHECK (occupied_to IS NULL OR occupied_to > occupied_from),
  CONSTRAINT fk_rack_placements_rack FOREIGN KEY (site_id, rack_id) REFERENCES racks (site_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_rack_placements_device FOREIGN KEY (site_id, device_id) REFERENCES devices (site_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ex_rack_placements_no_overlap EXCLUDE USING gist (
    rack_id WITH =,
    int8range(start_unit::bigint, end_unit::bigint, '[]') WITH &&,
    tstzrange(occupied_from, occupied_to, '[)') WITH &&
  )
);

CREATE TABLE network_prefixes (
  id uuid PRIMARY KEY,
  site_id uuid NOT NULL,
  parent_prefix_id uuid,
  prefix cidr NOT NULL,
  retired_at timestamptz,
  description text,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_network_prefixes_site_id UNIQUE (site_id, id),
  CONSTRAINT fk_network_prefixes_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_network_prefixes_parent FOREIGN KEY (site_id, parent_prefix_id) REFERENCES network_prefixes (site_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE ip_addresses (
  id uuid PRIMARY KEY,
  site_id uuid NOT NULL,
  prefix_id uuid NOT NULL,
  address inet NOT NULL,
  description text,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT ck_ip_addresses_host_mask CHECK (
    (family(address) = 4 AND masklen(address) = 32)
    OR (family(address) = 6 AND masklen(address) = 128)
  ),
  CONSTRAINT uq_ip_addresses_site_address UNIQUE (site_id, address),
  CONSTRAINT uq_ip_addresses_site_id UNIQUE (site_id, id),
  CONSTRAINT fk_ip_addresses_prefix FOREIGN KEY (site_id, prefix_id) REFERENCES network_prefixes (site_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE interface_ip_assignments (
  id uuid PRIMARY KEY,
  site_id uuid NOT NULL,
  interface_id uuid NOT NULL,
  ip_address_id uuid NOT NULL,
  assigned_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  released_at timestamptz,
  CONSTRAINT fk_interface_ip_assignments_interface FOREIGN KEY (site_id, interface_id) REFERENCES interfaces (site_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_interface_ip_assignments_ip FOREIGN KEY (site_id, ip_address_id) REFERENCES ip_addresses (site_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE vlans (
  id uuid PRIMARY KEY,
  site_id uuid NOT NULL,
  vlan_number integer NOT NULL CONSTRAINT ck_vlans_number CHECK (vlan_number BETWEEN 1 AND 4094),
  name text NOT NULL,
  description text,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_vlans_site_number UNIQUE (site_id, vlan_number),
  CONSTRAINT uq_vlans_site_id UNIQUE (site_id, id),
  CONSTRAINT fk_vlans_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE interface_vlan_memberships (
  id uuid PRIMARY KEY,
  site_id uuid NOT NULL,
  interface_id uuid NOT NULL,
  vlan_id uuid NOT NULL,
  membership_mode text NOT NULL CONSTRAINT ck_interface_vlan_membership_mode CHECK (membership_mode IN ('access', 'tagged', 'native')),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_interface_vlan_memberships_interface_vlan UNIQUE (interface_id, vlan_id),
  CONSTRAINT fk_interface_vlan_memberships_interface FOREIGN KEY (site_id, interface_id) REFERENCES interfaces (site_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_interface_vlan_memberships_vlan FOREIGN KEY (site_id, vlan_id) REFERENCES vlans (site_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE users (
  id uuid PRIMARY KEY,
  email text NOT NULL,
  display_name text NOT NULL,
  role_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_users_role FOREIGN KEY (role_id) REFERENCES roles (id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE user_credentials (
  user_id uuid PRIMARY KEY,
  password_hash text NOT NULL,
  status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  password_changed_at timestamptz,
  CONSTRAINT fk_user_credentials_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE user_sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  rotated_from_session_id uuid,
  token_digest bytea NOT NULL,
  CONSTRAINT ck_user_sessions_token_digest_length CHECK (octet_length(token_digest) = 32),
  CONSTRAINT uq_user_sessions_token_digest UNIQUE (token_digest),
  CONSTRAINT fk_user_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_user_sessions_predecessor FOREIGN KEY (rotated_from_session_id) REFERENCES user_sessions (id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE audit_logs (
  id uuid PRIMARY KEY,
  occurred_at timestamptz NOT NULL,
  actor_user_id uuid,
  actor_label text,
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id uuid,
  request_id uuid,
  summary text,
  CONSTRAINT fk_audit_logs_actor FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX uq_users_email_canonical ON users (lower(btrim(email)));
CREATE UNIQUE INDEX pi_interface_ip_assignments_active_ip ON interface_ip_assignments (site_id, ip_address_id) WHERE released_at IS NULL;
CREATE UNIQUE INDEX pi_interface_vlan_memberships_access ON interface_vlan_memberships (interface_id) WHERE membership_mode = 'access';
CREATE UNIQUE INDEX pi_interface_vlan_memberships_native ON interface_vlan_memberships (interface_id) WHERE membership_mode = 'native';

CREATE FUNCTION lock_integrity_mutations() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Integrity-sensitive writes require READ COMMITTED isolation'
      USING ERRCODE = '25001';
  END IF;
  PERFORM pg_advisory_xact_lock(2147483000, 17001);
  RETURN NULL;
END;
$$;

CREATE FUNCTION lock_user_credential_mutations() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Credential integrity writes require READ COMMITTED isolation'
      USING ERRCODE = '25001';
  END IF;
  PERFORM pg_advisory_xact_lock(2147483000, 17001);
  RETURN NULL;
END;
$$;

CREATE FUNCTION lock_credential_parent_user() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_user_id uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    v_user_id := OLD.user_id;
    PERFORM id FROM users WHERE id = v_user_id FOR UPDATE;
  END IF;
  IF TG_OP <> 'DELETE' AND (TG_OP = 'INSERT' OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    PERFORM id FROM users WHERE id = NEW.user_id FOR UPDATE;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION validate_exactly_one_user_credential(p_user_id uuid) RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE id = p_user_id)
     AND (SELECT count(*) FROM user_credentials WHERE user_id = p_user_id) <> 1 THEN
    RAISE EXCEPTION 'User must have exactly one Credential'
      USING ERRCODE = '23514', CONSTRAINT = 'ck_users_exactly_one_credential';
  END IF;
END;
$$;

CREATE FUNCTION validate_user_credential_change() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM validate_exactly_one_user_credential(OLD.id);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM validate_exactly_one_user_credential(NEW.id);
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION validate_credential_change() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM validate_exactly_one_user_credential(OLD.user_id);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM validate_exactly_one_user_credential(NEW.user_id);
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION reject_credentials_truncate() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'User Credentials cannot be truncated'
    USING ERRCODE = '23514', CONSTRAINT = 'ck_user_credentials_truncate_forbidden';
END;
$$;

CREATE TRIGGER users_credential_lock
BEFORE INSERT OR UPDATE OR DELETE ON users
FOR EACH STATEMENT EXECUTE FUNCTION lock_user_credential_mutations();
CREATE TRIGGER credentials_credential_lock
BEFORE INSERT OR UPDATE OR DELETE ON user_credentials
FOR EACH STATEMENT EXECUTE FUNCTION lock_user_credential_mutations();
CREATE TRIGGER credentials_no_truncate
BEFORE TRUNCATE ON user_credentials
FOR EACH STATEMENT EXECUTE FUNCTION reject_credentials_truncate();
CREATE TRIGGER credentials_parent_lock
BEFORE INSERT OR UPDATE OR DELETE ON user_credentials
FOR EACH ROW EXECUTE FUNCTION lock_credential_parent_user();
CREATE CONSTRAINT TRIGGER users_exactly_one_credential
AFTER INSERT OR UPDATE OR DELETE ON users
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_user_credential_change();
CREATE CONSTRAINT TRIGGER credentials_exactly_one_user
AFTER INSERT OR UPDATE OR DELETE ON user_credentials
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_credential_change();

CREATE FUNCTION validate_interface_vlan_compatibility(p_interface_id uuid) RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_mode text;
BEGIN
  SELECT vlan_mode INTO v_mode FROM interfaces WHERE id = p_interface_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM interface_vlan_memberships m
    WHERE m.interface_id = p_interface_id
      AND (
        v_mode IS NULL
        OR NOT (
          (v_mode = 'access' AND m.membership_mode = 'access')
          OR (v_mode = 'trunk' AND m.membership_mode IN ('tagged', 'native'))
        )
      )
  ) THEN
    RAISE EXCEPTION 'Interface VLAN mode is incompatible with its memberships'
      USING ERRCODE = '23514', CONSTRAINT = 'ck_interface_vlan_mode_membership_compatibility';
  END IF;
END;
$$;

CREATE FUNCTION validate_interface_vlan_change() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'interfaces' THEN
    IF TG_OP <> 'INSERT' THEN
      PERFORM validate_interface_vlan_compatibility(OLD.id);
    END IF;
    IF TG_OP <> 'DELETE' THEN
      PERFORM validate_interface_vlan_compatibility(NEW.id);
    END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN
      PERFORM validate_interface_vlan_compatibility(OLD.interface_id);
    END IF;
    IF TG_OP <> 'DELETE' THEN
      PERFORM validate_interface_vlan_compatibility(NEW.interface_id);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER interfaces_vlan_integrity_lock
BEFORE INSERT OR UPDATE OR DELETE ON interfaces
FOR EACH STATEMENT EXECUTE FUNCTION lock_integrity_mutations();
CREATE TRIGGER interface_vlan_memberships_integrity_lock
BEFORE INSERT OR UPDATE OR DELETE ON interface_vlan_memberships
FOR EACH STATEMENT EXECUTE FUNCTION lock_integrity_mutations();
CREATE CONSTRAINT TRIGGER interfaces_vlan_compatibility
AFTER INSERT OR UPDATE OR DELETE ON interfaces
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_interface_vlan_change();
CREATE CONSTRAINT TRIGGER memberships_vlan_compatibility
AFTER INSERT OR UPDATE OR DELETE ON interface_vlan_memberships
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_interface_vlan_change();

CREATE FUNCTION validate_connection_state(p_connection_id uuid) RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_type text;
  v_ended_at timestamptz;
  v_endpoint_count integer;
  v_distinct_endpoint_count integer;
  v_claim_count integer;
BEGIN
  SELECT connection_type, ended_at INTO v_type, v_ended_at
  FROM connections WHERE id = p_connection_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT count(*), count(DISTINCT interface_id)
  INTO v_endpoint_count, v_distinct_endpoint_count
  FROM connection_endpoints WHERE connection_id = p_connection_id;
  SELECT count(*) INTO v_claim_count
  FROM active_physical_connection_claims WHERE connection_id = p_connection_id;

  IF v_type = 'logical' THEN
    IF v_endpoint_count <> 0 OR v_claim_count <> 0 THEN
      RAISE EXCEPTION 'Logical Connections cannot have physical endpoints or claims'
        USING ERRCODE = '23514', CONSTRAINT = 'ck_logical_connection_has_no_physical_endpoints';
    END IF;
    RETURN;
  END IF;

  IF v_endpoint_count <> 2
     OR v_distinct_endpoint_count <> 2
     OR NOT EXISTS (SELECT 1 FROM connection_endpoints WHERE connection_id = p_connection_id AND endpoint_role = 'A')
     OR NOT EXISTS (SELECT 1 FROM connection_endpoints WHERE connection_id = p_connection_id AND endpoint_role = 'B') THEN
    RAISE EXCEPTION 'Physical Connections require distinct A and B endpoints'
      USING ERRCODE = '23514', CONSTRAINT = 'ck_physical_connection_endpoints';
  END IF;

  IF v_ended_at IS NULL THEN
    IF v_claim_count <> 2 OR EXISTS (
      SELECT 1
      FROM connection_endpoints e
      LEFT JOIN active_physical_connection_claims c
        ON c.connection_id = e.connection_id
       AND c.endpoint_role = e.endpoint_role
       AND c.interface_id = e.interface_id
      WHERE e.connection_id = p_connection_id AND c.connection_id IS NULL
    ) THEN
      RAISE EXCEPTION 'Active Physical Connections require matching active endpoint claims'
        USING ERRCODE = '23514', CONSTRAINT = 'ck_active_physical_connection_claims';
    END IF;
  ELSIF v_claim_count <> 0 THEN
    RAISE EXCEPTION 'Ended Physical Connections cannot retain active claims'
      USING ERRCODE = '23514', CONSTRAINT = 'ck_ended_physical_connection_has_no_claims';
  END IF;
END;
$$;

CREATE FUNCTION validate_connection_change() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'connections' THEN
    IF TG_OP <> 'INSERT' THEN
      PERFORM validate_connection_state(OLD.id);
    END IF;
    IF TG_OP <> 'DELETE' THEN
      PERFORM validate_connection_state(NEW.id);
    END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN
      PERFORM validate_connection_state(OLD.connection_id);
    END IF;
    IF TG_OP <> 'DELETE' THEN
      PERFORM validate_connection_state(NEW.connection_id);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION reject_connection_delete() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Connection history cannot be permanently deleted'
    USING ERRCODE = '23514', CONSTRAINT = 'ck_connections_history_retained';
END;
$$;

CREATE FUNCTION reject_connection_truncate() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Connection history cannot be truncated'
    USING ERRCODE = '23514', CONSTRAINT = 'ck_connections_history_retained';
END;
$$;

CREATE TRIGGER connections_integrity_lock
BEFORE INSERT OR UPDATE OR DELETE ON connections
FOR EACH STATEMENT EXECUTE FUNCTION lock_integrity_mutations();
CREATE TRIGGER connections_no_delete
BEFORE DELETE ON connections
FOR EACH ROW EXECUTE FUNCTION reject_connection_delete();
CREATE TRIGGER connections_no_truncate
BEFORE TRUNCATE ON connections
FOR EACH STATEMENT EXECUTE FUNCTION reject_connection_truncate();
CREATE TRIGGER connection_endpoints_integrity_lock
BEFORE INSERT OR UPDATE OR DELETE ON connection_endpoints
FOR EACH STATEMENT EXECUTE FUNCTION lock_integrity_mutations();
CREATE TRIGGER physical_claims_integrity_lock
BEFORE INSERT OR UPDATE OR DELETE ON active_physical_connection_claims
FOR EACH STATEMENT EXECUTE FUNCTION lock_integrity_mutations();
CREATE CONSTRAINT TRIGGER connections_integrity
AFTER INSERT OR UPDATE OR DELETE ON connections
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_connection_change();
CREATE CONSTRAINT TRIGGER endpoints_integrity
AFTER INSERT OR UPDATE OR DELETE ON connection_endpoints
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_connection_change();
CREATE CONSTRAINT TRIGGER claims_integrity
AFTER INSERT OR UPDATE OR DELETE ON active_physical_connection_claims
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_connection_change();

CREATE FUNCTION validate_prefix_site(p_site_id uuid) RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM network_prefixes child
    LEFT JOIN network_prefixes parent
      ON parent.id = child.parent_prefix_id
     AND parent.site_id = child.site_id
     AND parent.retired_at IS NULL
    WHERE child.site_id = p_site_id
      AND child.retired_at IS NULL
      AND child.parent_prefix_id IS NOT NULL
      AND (parent.id IS NULL OR NOT (parent.prefix >> child.prefix))
  ) THEN
    RAISE EXCEPTION 'Current Prefix parent must strictly contain its child in the same Site'
      USING ERRCODE = '23514', CONSTRAINT = 'ck_network_prefix_parent_containment';
  END IF;

  IF EXISTS (
    WITH RECURSIVE ancestry(origin_id, ancestor_id, parent_id, path, cycle) AS (
      SELECT id, id, parent_prefix_id, ARRAY[id], false
      FROM network_prefixes
      WHERE site_id = p_site_id AND retired_at IS NULL
      UNION ALL
      SELECT a.origin_id, p.id, p.parent_prefix_id, a.path || p.id, p.id = ANY(a.path)
      FROM ancestry a
      JOIN network_prefixes p ON p.id = a.parent_id AND p.site_id = p_site_id AND p.retired_at IS NULL
      WHERE a.parent_id IS NOT NULL AND NOT a.cycle
    )
    SELECT 1 FROM ancestry WHERE cycle
  ) THEN
    RAISE EXCEPTION 'Current Prefix hierarchy cannot contain a cycle'
      USING ERRCODE = '23514', CONSTRAINT = 'ck_network_prefix_acyclic';
  END IF;

  IF EXISTS (
    WITH RECURSIVE ancestors(descendant_id, ancestor_id) AS (
      SELECT id, parent_prefix_id
      FROM network_prefixes
      WHERE site_id = p_site_id AND retired_at IS NULL AND parent_prefix_id IS NOT NULL
      UNION ALL
      SELECT a.descendant_id, p.parent_prefix_id
      FROM ancestors a
      JOIN network_prefixes p ON p.id = a.ancestor_id AND p.site_id = p_site_id AND p.retired_at IS NULL
      WHERE p.parent_prefix_id IS NOT NULL
    )
    SELECT 1
    FROM network_prefixes a
    JOIN network_prefixes b ON b.site_id = a.site_id AND b.id > a.id
    WHERE a.site_id = p_site_id
      AND a.retired_at IS NULL
      AND b.retired_at IS NULL
      AND a.prefix && b.prefix
      AND NOT (
        EXISTS (SELECT 1 FROM ancestors x WHERE x.descendant_id = a.id AND x.ancestor_id = b.id)
        OR EXISTS (SELECT 1 FROM ancestors x WHERE x.descendant_id = b.id AND x.ancestor_id = a.id)
      )
  ) THEN
    RAISE EXCEPTION 'Overlapping current Prefixes must be related by the parent hierarchy'
      USING ERRCODE = '23514', CONSTRAINT = 'ck_network_prefix_unrelated_overlap';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM ip_addresses ip
    LEFT JOIN network_prefixes p ON p.id = ip.prefix_id AND p.site_id = ip.site_id
    WHERE ip.site_id = p_site_id
      AND (p.id IS NULL OR p.retired_at IS NOT NULL OR NOT (p.prefix >>= ip.address))
  ) THEN
    RAISE EXCEPTION 'Current IP addresses must belong to a containing current Prefix in the same Site'
      USING ERRCODE = '23514', CONSTRAINT = 'ck_ip_address_current_prefix_containment';
  END IF;
END;
$$;

CREATE FUNCTION reject_used_prefix_identity_change() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (NEW.prefix IS DISTINCT FROM OLD.prefix OR NEW.site_id IS DISTINCT FROM OLD.site_id)
     AND (
       EXISTS (SELECT 1 FROM network_prefixes WHERE parent_prefix_id = OLD.id AND retired_at IS NULL)
       OR EXISTS (SELECT 1 FROM ip_addresses WHERE prefix_id = OLD.id)
     ) THEN
    RAISE EXCEPTION 'A used Prefix cannot change Site or range; replace it with a distinct Prefix'
      USING ERRCODE = '23514', CONSTRAINT = 'ck_used_network_prefix_immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION reject_prefix_delete() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Prefix history cannot be permanently deleted'
    USING ERRCODE = '23514', CONSTRAINT = 'ck_network_prefixes_history_retained';
END;
$$;

CREATE FUNCTION reject_prefix_truncate() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Prefix history cannot be truncated'
    USING ERRCODE = '23514', CONSTRAINT = 'ck_network_prefixes_history_retained';
END;
$$;

CREATE FUNCTION validate_prefix_change() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'network_prefixes' THEN
    IF TG_OP <> 'INSERT' THEN
      PERFORM validate_prefix_site(OLD.site_id);
    END IF;
    IF TG_OP <> 'DELETE' THEN
      PERFORM validate_prefix_site(NEW.site_id);
    END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN
      PERFORM validate_prefix_site(OLD.site_id);
    END IF;
    IF TG_OP <> 'DELETE' THEN
      PERFORM validate_prefix_site(NEW.site_id);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER network_prefixes_integrity_lock
BEFORE INSERT OR UPDATE OR DELETE ON network_prefixes
FOR EACH STATEMENT EXECUTE FUNCTION lock_integrity_mutations();
CREATE TRIGGER network_prefixes_no_delete
BEFORE DELETE ON network_prefixes
FOR EACH ROW EXECUTE FUNCTION reject_prefix_delete();
CREATE TRIGGER network_prefixes_no_truncate
BEFORE TRUNCATE ON network_prefixes
FOR EACH STATEMENT EXECUTE FUNCTION reject_prefix_truncate();
CREATE TRIGGER ip_addresses_prefix_integrity_lock
BEFORE INSERT OR UPDATE OR DELETE ON ip_addresses
FOR EACH STATEMENT EXECUTE FUNCTION lock_integrity_mutations();
CREATE TRIGGER network_prefixes_used_identity_immutable
BEFORE UPDATE ON network_prefixes
FOR EACH ROW EXECUTE FUNCTION reject_used_prefix_identity_change();
CREATE CONSTRAINT TRIGGER network_prefixes_integrity
AFTER INSERT OR UPDATE OR DELETE ON network_prefixes
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_prefix_change();
CREATE CONSTRAINT TRIGGER ip_addresses_prefix_integrity
AFTER INSERT OR UPDATE OR DELETE ON ip_addresses
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_prefix_change();

CREATE FUNCTION validate_rack_capacity(p_rack_id uuid) RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_capacity integer;
BEGIN
  SELECT capacity_units INTO v_capacity FROM racks WHERE id = p_rack_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM rack_placements WHERE rack_id = p_rack_id AND end_unit > v_capacity) THEN
    RAISE EXCEPTION 'Rack capacity cannot be reduced below an existing placement'
      USING ERRCODE = '23514', CONSTRAINT = 'ck_rack_placement_capacity';
  END IF;
END;
$$;

CREATE FUNCTION validate_rack_change() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'racks' THEN
    IF TG_OP <> 'INSERT' THEN
      PERFORM validate_rack_capacity(OLD.id);
    END IF;
    IF TG_OP <> 'DELETE' THEN
      PERFORM validate_rack_capacity(NEW.id);
    END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN
      PERFORM validate_rack_capacity(OLD.rack_id);
    END IF;
    IF TG_OP <> 'DELETE' THEN
      PERFORM validate_rack_capacity(NEW.rack_id);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER racks_integrity_lock
BEFORE INSERT OR UPDATE OR DELETE ON racks
FOR EACH STATEMENT EXECUTE FUNCTION lock_integrity_mutations();
CREATE TRIGGER rack_placements_integrity_lock
BEFORE INSERT OR UPDATE OR DELETE ON rack_placements
FOR EACH STATEMENT EXECUTE FUNCTION lock_integrity_mutations();
CREATE CONSTRAINT TRIGGER racks_capacity_integrity
AFTER INSERT OR UPDATE OR DELETE ON racks
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_rack_change();
CREATE CONSTRAINT TRIGGER placements_capacity_integrity
AFTER INSERT OR UPDATE OR DELETE ON rack_placements
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_rack_change();

REVOKE TRUNCATE ON users, user_credentials FROM PUBLIC;

-- migrate:down

DROP TABLE audit_logs;
DROP TABLE user_sessions;
DROP TABLE user_credentials;
DROP TABLE users;
DROP TABLE interface_vlan_memberships;
DROP TABLE vlans;
DROP TABLE interface_ip_assignments;
DROP TABLE ip_addresses;
DROP TABLE network_prefixes;
DROP TABLE rack_placements;
DROP TABLE racks;
DROP TABLE active_physical_connection_claims;
DROP TABLE connection_endpoints;
DROP TABLE connections;
DROP TABLE interfaces;
DROP TABLE devices;
DROP TABLE roles;
DROP TABLE device_types;
DROP TABLE sites;

DROP FUNCTION validate_rack_change();
DROP FUNCTION validate_rack_capacity(uuid);
DROP FUNCTION validate_prefix_change();
DROP FUNCTION reject_used_prefix_identity_change();
DROP FUNCTION validate_prefix_site(uuid);
DROP FUNCTION validate_connection_change();
DROP FUNCTION validate_connection_state(uuid);
DROP FUNCTION reject_connection_truncate();
DROP FUNCTION reject_connection_delete();
DROP FUNCTION reject_prefix_truncate();
DROP FUNCTION reject_prefix_delete();
DROP FUNCTION validate_interface_vlan_change();
DROP FUNCTION validate_interface_vlan_compatibility(uuid);
DROP FUNCTION validate_credential_change();
DROP FUNCTION reject_credentials_truncate();
DROP FUNCTION validate_user_credential_change();
DROP FUNCTION validate_exactly_one_user_credential(uuid);
DROP FUNCTION lock_credential_parent_user();
DROP FUNCTION lock_user_credential_mutations();
DROP FUNCTION lock_integrity_mutations();
