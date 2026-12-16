# Database migrations

The initial Version 1 schema is defined by the active Post-CR-001 successor baseline, CR-002,
and CR-003 in `docs/database/` and `docs/changes/`. The timestamped SQL file in this directory
implements those approved relations and integrity rules.

`20261215145800_add_login_rate_limits.sql` adds the account-only authentication throttling
store. It is separate from the Owner-approved 19-table/268-entry Runtime matrix and grants
only the required limiter-column SELECT/INSERT/UPDATE privileges plus table-level DELETE.
Its effective ownership and Runtime ACL must be included in separately authorized
post-migration verification. See the local
[login rate-limit operations note](../../../../docs/database/login-rate-limit-operations.md)
for key provisioning, controlled overlap rotation, fail-closed behavior, and residual
account-targeted throttling risk. This documentation does not authorize migration execution.

**Production status — Owner-supplied, not independently verified (latest report 2026-12-06):**
CR-004 and the Bootstrap temporary-privilege Cleanup are reported complete. The reported
Cleanup removes both temporary Migrator memberships and the two Function Owner `CREATE`
grants, while retaining each Function Owner's `USAGE`. The Production status of Bootstrap
migration `20261203100000` is **UNVERIFIED**: the execution runbook reports it applied, while
the unified readiness report contains older statements that it remains pending. Neither local
migration source nor these conflicting reports establish the live ledger/object state.
Copilot did not independently query Neon. Obtain fresh read-only Production evidence before
relying on either the Cleanup or migration state. Supplied diagnostics also report
`neondb_owner` as non-superuser with `CREATEROLE`, owner of `neondb`, and `pg_database_owner`
as owner of `public`; Neon acceptance of any proposed write remains unverified.
See the [authoritative production execution runbook](../../../../docs/database/production-execution-runbook.md)
for the current staged status and authority gates.

`20261121110000_harden_credential_parent_lock.sql` is a post-freeze forward migration
tracked by CR-004. It does not modify the frozen initial migration. It hardens only the
Credential parent-User lock trigger function and requires the separately provisioned
`obk_netops_credential_lock_owner` role plus a verified, authorized migration executor capable
of transferring function ownership. The migration explicitly assumes the function-owner role
inside its transaction for the function ACL revoke, then resets the role before dbmate records
the migration. The temporary schema `CREATE` grant and migration-role membership are cleaned
up by their separately authorized grantors after success or failure. The Owner reports it was
applied in Production and Checkpoint A passed, but that status conflicts with older statements
in the unified readiness report; Copilot did not independently query Neon. The latest
role/grant facts still require fresh read-only confirmation before subsequent operations;
function ownership, ACL, trigger, RLS, and ledger state must pass the applicable checkpoint
gates. The dedicated local
[CR-004 migration preflight](../../scripts/preflightCr004Migration.js) is a
historical pre-apply diagnostic, not the current gate after CR-004 is reported
applied; do not use it to authorize or rerun that migration. It uses only
`DBMATE_DATABASE_URL` and read-only SQL; it does not replace independent target/Direct-Unpooled
confirmation. See
[`CR-004`](../../../../docs/changes/CR-004-credential-parent-lock-definer.md) and the
[CR-004 owner provisioning SQL](../../../../docs/database/proposed-cr004-credential-lock-provisioning.sql),
the [temporary privilege cleanup SQL](../../../../docs/database/cr-004-credential-lock-cleanup.sql),
and the separate [Bootstrap provisioning SQL](../../../../docs/database/proposed-bootstrap-role-provisioning.sql).
The earlier ordered production read-only evidence package is
[`cr-004-production-read-only-preflight.md`](../../../../docs/database/cr-004-production-read-only-preflight.md);
it is preparation only. Its historical statements about missing provisioning are superseded by
the Owner-reported status note, not by an independent Copilot database query.

## Initial Admin Bootstrap hardening

`20261203100000_secure_initial_admin_bootstrap.sql` is a separate proposed,
forward-only migration. It moves the zero-User check, fixed Admin Role check,
shared transaction lock, User/Credential inserts, and fixed system Audit insert
into one `SECURITY DEFINER` function. A companion Audit trigger rejects direct
INSERT/UPDATE of the Bootstrap event by generic database identities. The
dedicated Bootstrap login receives
only `EXECUTE` on that function; it is not granted direct table privileges or
direct advisory-lock execution. Its non-login function owner receives only the
required column grants and must not be a table owner or have `BYPASSRLS`.
The CR-004 function and Bootstrap entry-point function use `row_security = on`;
this is fail-closed for row-security behavior and does not enable RLS by itself.
Live RLS flags and policies must be verified after migration.

The artifacts below are all **PROPOSED — NOT EXECUTED**:

- [`proposed-bootstrap-function-provisioning.sql`](../../../../docs/database/proposed-bootstrap-function-provisioning.sql)
  creates the dedicated non-login function owner and its scoped grants, plus
  temporary migration membership and schema `CREATE`, in four independently
  committed stages with identity/authority guards. The approved executor
  assignment is `neondb_owner` for role creation, schema grant, and the new
  role's Migrator membership; `obk_netops_migrator` executes the five column
  grants as owner of the four target tables. PostgreSQL 18 gives a non-superuser
  CREATEROLE role ADMIN OPTION on a role it creates; verify that creator edge
  before using it. Each commit requires a read-only postcondition check before
  the next stage. These PostgreSQL semantics do not guarantee Neon provider
  acceptance. The Bootstrap migration
  must `SET LOCAL ROLE` to this owner before creating its functions, reset to
  grant Migrator EXECUTE on the exact Audit Guard function for trigger creation,
  reset to Migrator to create the trigger on Migrator-owned `audit_logs`, then
  assume the owner again to revoke Migrator and PUBLIC EXECUTE before commit.
  The migration aborts transactionally if any other direct Guard EXECUTE
  grantee remains. Checkpoint B verifies only the function owner retains Guard
  EXECUTE. Do not rely on default PUBLIC EXECUTE or the owner's `CREATE` grant
  to authorize function creation by Migrator.
- [`bootstrap-pre-migration-read-only-preflight.sql`](../../../../docs/database/bootstrap-pre-migration-read-only-preflight.sql)
  is the consolidated, read-only gate after Bootstrap function-owner
  provisioning and before the isolated Bootstrap migration. It ends with
  `ROLLBACK`; it does not provision roles or change privileges. Run it only
  after independently confirming the Production project, branch, and
  Direct/Unpooled target.
- [`proposed-bootstrap-role-provisioning.sql`](../../../../docs/database/proposed-bootstrap-role-provisioning.sql)
  creates the isolated Bootstrap login with no table or lock grants.
- [`proposed-integrity-lock-acl.sql`](../../../../docs/database/proposed-integrity-lock-acl.sql)
  intentionally contains no GRANT or REVOKE. The live built-in
  advisory-lock ACL is not treated as an authorization boundary and is not
  changed without a separate Owner-approved ACL administrator and complete
  caller inventory.
- [`proposed-bootstrap-function-cleanup.sql`](../../../../docs/database/proposed-bootstrap-function-cleanup.sql)
  removes the temporary Bootstrap function-owner schema `CREATE` and
  migration-role membership after the migration outcome is established.

Current required order, subject to separate Owner/authority approvals:

1. Recheck the reported CR-004 completion and Checkpoint A read-only using the
   approved target. Do not rerun CR-004.
2. Obtain explicit provisioning authorization, then execute the four
   independently verified Bootstrap provisioning stages in order. Never
   replay a committed or outcome-ambiguous stage.
3. Run the consolidated Bootstrap preflight against the confirmed
   Direct/Unpooled target. Stop on every missing, unexpected, or ambiguous
   result; the preflight is not write authorization.
4. Obtain separate migration authorization before the isolated Bootstrap
   migration. Verify Checkpoint B read-only.
5. After both migration outcomes are established, obtain separate cleanup
   authorization and perform Bootstrap and CR-004 cleanup as one coordinated
   stage. Preserve the existing CR-004 Migrator membership until then.
6. Verify Checkpoint C.
7. Runtime grants, Role Seed, and one-time Bootstrap each require their own
   stage gates and explicit authorization. Bootstrap execution is not
   authorized by provisioning or migration approval.

Do not change the built-in advisory-lock ACL. Reconcile the shared
`(2147483000, 17001)` protocol in source; PUBLIC EXECUTE is not an
authorization boundary. Before Bootstrap migration, the function owner must
have fresh-confirmed `public` USAGE/CREATE. Migrator needs `public` USAGE and must own
`public.audit_logs` or have effective `TRIGGER` privilege for Audit Guard
trigger creation; Migrator `public CREATE` is not required by the corrected
migration. The migration uses the temporary SET membership to create functions
as their final owner, resets to Migrator for the table trigger, and assumes the
owner again for function ACL changes. CR-004's `SECURITY DEFINER` parent-lock
trigger remains a prerequisite. Cleanup order and partial-outcome handling
remain as described in the Runbook; resolve ambiguity through authorized
read-only verification and never retry automatically.

See the
[unified Bootstrap readiness report](../../../../docs/database/initial-admin-bootstrap-unified-readiness-report.md)
for local implementation status, focused test evidence, unverified production
facts, and required Owner/operation gates.

Creating a migration file does not authorize applying it. Database targets, extension
availability, and migration execution remain subject to their separate operational approvals.

WARNING: This migration’s Down section drops all 19 Version 1 application tables and permanently deletes their data. Use Down only in a verified disposable environment. For data-preserving recovery, use the approved backup/PITR restore procedure or a reviewed forward repair. The btree_gist extension is intentionally retained.

## Guarded destructive Down execution

Migration Down is not an ordinary rollback or a Production recovery procedure. The approved package entrypoint is:

`npm run migration:down:guard -- --destructive-confirmation=DELETE_ALL_V1_DATA --disposable-confirmation=CONFIRM_DISPOSABLE_SYNTHETIC_TARGET --target-id=<approved-target-label> --target-confirmation=<same-approved-target-label> --authorization-ref=<approved-authorization-reference>`

Every confirmation is required. The target label must be an exact operator-confirmed disposable target label; it is not inferred from the database name or from whether a target happens not to be named `production`. The wrapper cannot inspect database identity or credentials, and therefore its target-confirmation fields are operator controls, not proof that the live database is the intended target.

The wrapper rejects missing or mismatched operator confirmations. It does not start dbmate and does not claim to verify the actual database target or independent authorization. Matching `--target-id` and `--target-confirmation` values are operator confirmations only; they do not prove that `DBMATE_DATABASE_URL` points to that target. The `--authorization-ref` value is also only an operator-supplied reference unless an independently implemented authorization mechanism is later approved and added.

Actual database identity must be verified externally before any authorized Migration Down attempt. Independent authorization, Migration credential separation, direct/unpooled connection verification, disposable/synthetic-data confirmation, permissions, backup/recovery readiness, and a named operator must all be established outside this wrapper. The wrapper does not prevent direct invocation of `dbmate rollback`, alternate binaries, database clients, or SQL. Documentation and the package script are therefore not a false guarantee of Production protection.

## Role Seed and identity separation

After the initial migration, initialize only the approved Roles with:

`npm run seed:roles`

The script requires `ROLE_SEED_DATABASE_URL`. It does not read `DATABASE_URL`, `DBMATE_DATABASE_URL`, `.env`, or `.env.local`. It uses a transaction and fails closed for missing configuration, mismatched approved rows, or unexpected Role records.

Stable Role mapping:

- `7c4e8e21-6e2c-4a21-9a5d-100000000001` — `admin` — `Admin`
- `7c4e8e21-6e2c-4a21-9a5d-100000000002` — `network-engineer` — `Network Engineer`
- `7c4e8e21-6e2c-4a21-9a5d-100000000003` — `viewer` — `Viewer`

The seed never generates new UUIDs. A matching row is accepted; a UUID or display-name mismatch and any unexpected Role code stop the transaction.

Before reading existing Role rows, the seed acquires the shared application transaction-level PostgreSQL advisory lock `pg_advisory_xact_lock(2147483000, 17001)` after `BEGIN`. This key is shared by Runtime integrity transactions and the Bootstrap function, so Role Seed, Bootstrap Role checks, and Credential/User mutations participate in the same concurrency protocol. The lock, validation, inserts, and commit remain in the same transaction. Advisory locking is a concurrency mechanism, not an authorization boundary; exclusive Role-write privileges and the dedicated function/identity controls remain mandatory.

Runtime credentials remain SELECT-only on `roles`; the dedicated Role Seed identity is only expected to have narrowly scoped read and insert privileges for `roles`. A separate Migration identity owns and executes schema migrations; it must not be the Vercel Runtime identity.

## PostgreSQL and dbmate prerequisites

The initial migration requires PostgreSQL 18-compatible features and the `btree_gist` extension for Rack Placement overlap enforcement. Actual PostgreSQL version, extension installation, effective privileges, and migration ledger state remain target-side facts requiring separate verification. The migration directory is `src/database/migrations`; the exact Up command is:

`npm run dbmate:migrate`

This runs dbmate with `--migrations-dir ./src/database/migrations --env DBMATE_DATABASE_URL --migration-lock --migration-lock-timeout 5m migrate`. Migration execution requires a direct/session-capable `DBMATE_DATABASE_URL`; transaction-pooling is not assumed to support the session-level migration lock. dbmate records applied version numbers in `schema_migrations`; it does not store migration content checksums and therefore cannot prove artifact drift by itself.
