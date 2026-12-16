-- migrate:up

CREATE TABLE public.login_rate_limits (
  key_id bytea NOT NULL,
  account_digest bytea NOT NULL,
  failed_attempts integer NOT NULL,
  window_started_at timestamptz NOT NULL,
  window_expires_at timestamptz NOT NULL,
  delay_until timestamptz,
  CONSTRAINT pk_login_rate_limits PRIMARY KEY (key_id, account_digest),
  CONSTRAINT ck_login_rate_limits_key_id_length
    CHECK (octet_length(key_id) = 32),
  CONSTRAINT ck_login_rate_limits_digest_length
    CHECK (octet_length(account_digest) = 32),
  CONSTRAINT ck_login_rate_limits_failed_attempts
    CHECK (failed_attempts >= 1),
  CONSTRAINT ck_login_rate_limits_window
    CHECK (window_expires_at > window_started_at)
);

CREATE INDEX ix_login_rate_limits_window_expires_at
  ON public.login_rate_limits (window_expires_at);

REVOKE ALL ON TABLE public.login_rate_limits FROM PUBLIC;
REVOKE ALL ON TABLE public.login_rate_limits FROM obk_netops_runtime;
GRANT SELECT (
  key_id,
  account_digest,
  failed_attempts,
  window_started_at,
  window_expires_at,
  delay_until
) ON TABLE public.login_rate_limits TO obk_netops_runtime;
GRANT INSERT (
  key_id,
  account_digest,
  failed_attempts,
  window_started_at,
  window_expires_at,
  delay_until
) ON TABLE public.login_rate_limits TO obk_netops_runtime;
GRANT UPDATE (
  failed_attempts,
  window_started_at,
  window_expires_at,
  delay_until
) ON TABLE public.login_rate_limits TO obk_netops_runtime;
GRANT DELETE ON TABLE public.login_rate_limits TO obk_netops_runtime;

-- migrate:down
DROP TABLE public.login_rate_limits;
