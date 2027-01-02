-- API access for a personal app (.github/hosting/DESIGN.md §2.6, §5.3.2). A person's own API clients (OAuth client
-- credentials) for a personal app that opts in (agentAccess), owned by the person only; access tokens take their owner
-- from their client. A credential change, or the account being disabled, drops every client's secrets and tokens:
-- the client keeps its id and name and needs a new secret, made with a fresh sign-in.
--
-- Additive, so the previous release keeps working against it while this one deploys: it reads neither table, and no
-- personal client exists before this release makes one. The triggers fire on the previous release's credential changes
-- and disables too, and find nothing until then.

CREATE TABLE personal_clients (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  app TEXT NOT NULL,
  name TEXT NOT NULL,
  access TEXT NOT NULL CHECK (access IN ('VIEWER', 'EDITOR')),
  client_id TEXT NOT NULL UNIQUE,
  secret_hash TEXT,
  previous_secret_hash TEXT,
  previous_secret_expires_at INTEGER,
  needs_secret INTEGER NOT NULL DEFAULT 0 CHECK (needs_secret IN (0, 1)),
  credential_version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  rotated_at INTEGER,
  last_used_at INTEGER,
  CHECK ((needs_secret = 1) = (secret_hash IS NULL)),
  CHECK ((previous_secret_hash IS NULL) = (previous_secret_expires_at IS NULL)),
  CHECK (previous_secret_hash IS NULL OR secret_hash IS NOT NULL)
) STRICT;

CREATE INDEX personal_clients_by_owner ON personal_clients (user_id, app);
CREATE INDEX personal_clients_by_previous_expiry ON personal_clients (previous_secret_expires_at) WHERE previous_secret_expires_at IS NOT NULL;

-- Access tokens only (an hour, no refresh token), with the hash of the secret that issued each one: a token works only
-- while that secret does.
CREATE TABLE personal_client_tokens (
  token_hash TEXT PRIMARY KEY,
  personal_client_id TEXT NOT NULL REFERENCES personal_clients (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind = 'access'),
  client_secret_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE INDEX personal_client_tokens_by_client ON personal_client_tokens (personal_client_id);
CREATE INDEX personal_client_tokens_by_expiry ON personal_client_tokens (expires_at);

-- A changed credential version (a password set, changed or reset, two-step sign-in turned on or off) drops the
-- person's API client secrets in every personal app, as users_credential_change_ends_personal_grants (0015) ends their
-- agents: nothing an intruder knew survives the recovery.
CREATE TRIGGER users_credential_change_drops_personal_client_secrets AFTER UPDATE OF credential_version ON users WHEN NEW.credential_version <> OLD.credential_version BEGIN DELETE FROM personal_client_tokens WHERE personal_client_id IN (SELECT id FROM personal_clients WHERE user_id = NEW.id); UPDATE personal_clients SET secret_hash = NULL, previous_secret_hash = NULL, previous_secret_expires_at = NULL, needs_secret = 1 WHERE user_id = NEW.id; END;

-- Disabling an account (the operator console, DESIGN.md §11.3) does the same, so reinstating it starts from a fresh
-- sign-in; suspending keeps them, refused while it lasts. A trigger, so a previous Worker's disable does it too.
CREATE TRIGGER users_disabled_drops_personal_client_secrets AFTER UPDATE OF status ON users WHEN NEW.status = 'disabled' AND OLD.status <> 'disabled' BEGIN DELETE FROM personal_client_tokens WHERE personal_client_id IN (SELECT id FROM personal_clients WHERE user_id = NEW.id); UPDATE personal_clients SET secret_hash = NULL, previous_secret_hash = NULL, previous_secret_expires_at = NULL, needs_secret = 1 WHERE user_id = NEW.id; END;
