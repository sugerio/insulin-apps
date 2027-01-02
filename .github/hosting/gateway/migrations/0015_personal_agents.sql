-- Connect AI for a personal app (.github/hosting/DESIGN.md §2.6, §5.1, §5.2). A person's own AI agents for a personal
-- app that opts in (agentAccess): grants, codes and tokens in tables of their own, owned by the person only; codes and
-- tokens take their owner from their grant. A session records when its holder last proved a credential
-- (authenticated_at, NULL = not fresh), and Confirm it's you records what it waits for in session_confirmations.
--
-- Additive, so the previous release keeps working against it while this one deploys: its inserts name their columns
-- (a session it makes has authenticated_at NULL, a pending single sign-on it starts is a sign-in), it reads none of
-- the new columns or tables, and no personal row exists before this release runs.

ALTER TABLE sessions ADD COLUMN authenticated_at INTEGER;

-- What a person allowed: one MCP client acting as them in one personal app, with the access they chose, until
-- expires_at, under the credential version they had then. client_id stays the shared registration (oauth_clients).
CREATE TABLE personal_grants (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES oauth_clients (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  app TEXT NOT NULL,
  access TEXT NOT NULL CHECK (access IN ('VIEWER', 'EDITOR')),
  credential_version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_used_at INTEGER
) STRICT;

CREATE INDEX personal_grants_by_owner ON personal_grants (user_id, app, expires_at);
CREATE INDEX personal_grants_by_client ON personal_grants (client_id);
CREATE INDEX personal_grants_by_expiry ON personal_grants (expires_at);

CREATE TABLE personal_codes (
  code_hash TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES personal_grants (id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
) STRICT;

CREATE INDEX personal_codes_by_grant ON personal_codes (grant_id);
CREATE INDEX personal_codes_by_expiry ON personal_codes (expires_at);

CREATE TABLE personal_grant_tokens (
  token_hash TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES personal_grants (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
) STRICT;

CREATE INDEX personal_grant_tokens_by_grant ON personal_grant_tokens (grant_id);
CREATE INDEX personal_grant_tokens_by_expiry ON personal_grant_tokens (expires_at);

-- Confirm it's you through Google or single sign-on, while the browser is at the provider and, with two-step sign-in
-- on, until the code: one per session, for the user and credential version that started it, single use. Single sign-on
-- records its provider at the version the confirmation started under, which every step up to the code carries.
CREATE TABLE session_confirmations (
  session_hash TEXT PRIMARY KEY REFERENCES sessions (id_hash) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  credential_version INTEGER NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('google', 'sso')),
  connection_id TEXT REFERENCES sso_connections (id) ON DELETE CASCADE,
  connection_version INTEGER,
  request_hash TEXT NOT NULL UNIQUE,
  return_to TEXT NOT NULL,
  factor_at INTEGER,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  CHECK ((method = 'sso') = (connection_id IS NOT NULL) AND (method = 'sso') = (connection_version IS NOT NULL))
) STRICT;

CREATE INDEX session_confirmations_by_expiry ON session_confirmations (expires_at);

-- What a pending single sign-on request is for: a sign-in (every row the previous release wrote), or a confirmation,
-- which never becomes a sign-in, even when its confirmation is gone.
ALTER TABLE sso_requests ADD COLUMN purpose TEXT NOT NULL DEFAULT 'sign_in' CHECK (purpose IN ('sign_in', 'confirm'));

-- A changed credential version (a password set, changed or reset, two-step sign-in turned on or off) ends the person's
-- agents in every personal app, and any Confirm it's you they had started, as users_credential_change_ends_grants does
-- for organizations' agents (0010).
CREATE TRIGGER users_credential_change_ends_personal_grants AFTER UPDATE OF credential_version ON users WHEN NEW.credential_version <> OLD.credential_version BEGIN DELETE FROM personal_grants WHERE user_id = NEW.id; DELETE FROM session_confirmations WHERE user_id = NEW.id; END;

-- An operator disabling an account (DESIGN.md §11.3) ends its personal agents too, as it ends its sessions and its
-- organizations' agents, so reinstating it starts from a fresh sign-in; a suspension keeps them, refused while it
-- lasts. A trigger, so a disable the previous release makes while this one deploys ends them as well.
CREATE TRIGGER users_disabled_drops_personal_grants AFTER UPDATE OF status ON users WHEN NEW.status = 'disabled' AND OLD.status <> 'disabled' BEGIN DELETE FROM personal_grants WHERE user_id = NEW.id; END;
