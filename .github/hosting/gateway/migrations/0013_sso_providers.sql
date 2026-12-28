-- Identity providers on verified domains (.github/hosting/DESIGN.md §7). An organization's one SSO connection becomes
-- up to five identity providers, each tied to one of its verified domains, added and deleted but never edited, turned
-- off and on (each raising its version, so a sign-in started before can't finish after); "Require SSO" becomes the
-- organization's setting, which turns off password and Google sign-in for addresses in each verified domain that has
-- an enabled provider; and the role single sign-on and SCIM give new members becomes the organization's.
--
-- sso_connections is rebuilt because SQLite can't drop a column's UNIQUE in place, and sso_requests with it, since it
-- references sso_connections. D1 keeps foreign keys on, and deferring them doesn't stop ON DELETE CASCADE, so the
-- child table is copied and dropped *before* its parent: dropping the old sso_connections then cascades to nothing.
-- Every connection keeps its id, which every identity provider already holds (entity ID, ACS, redirect URI). An
-- organization with exactly one verified domain has its connection tied to it; any other connection is kept untied
-- and off, to be replaced by a provider on a verified domain.
--
-- require_sso and default_role stay, unused by this release: the previous release reads them in every password
-- sign-in while this migration has run and the new gateway isn't deployed yet. A later release drops them.
-- Triggers are written on one line each (the test harness splits statements at a semicolon that ends a line).

-- Requirement 4's setting, and the role for new members, copied from each organization's connection.
ALTER TABLE orgs ADD COLUMN sso_required INTEGER NOT NULL DEFAULT 0 CHECK (sso_required IN (0, 1));
ALTER TABLE orgs ADD COLUMN sso_default_role TEXT NOT NULL DEFAULT 'VIEWER' CHECK (sso_default_role IN ('EDITOR', 'VIEWER'));
UPDATE orgs SET sso_default_role = (SELECT c.default_role FROM sso_connections c WHERE c.org_id = orgs.id)
  WHERE EXISTS (SELECT 1 FROM sso_connections c WHERE c.org_id = orgs.id);

-- An identity provider: SAML 2.0 or OpenID Connect, signing in addresses of one verified domain. Its domain can't
-- outlive the organization's claim on it (the composite foreign key); a provider without a domain (an untied
-- connection from before this migration) can never be on.
CREATE TABLE sso_connections_next (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  domain TEXT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  protocol TEXT NOT NULL CHECK (protocol IN ('saml', 'oidc')),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1) AND (enabled = 0 OR domain IS NOT NULL)),
  require_sso INTEGER NOT NULL DEFAULT 0 CHECK (require_sso IN (0, 1)),
  default_role TEXT NOT NULL CHECK (default_role IN ('EDITOR', 'VIEWER')),
  saml_entity_id TEXT,
  saml_sso_url TEXT,
  saml_certificates TEXT CHECK (saml_certificates IS NULL OR (json_valid(saml_certificates) AND json_type(saml_certificates) = 'array')),
  oidc_issuer TEXT,
  oidc_client_id TEXT,
  oidc_client_secret TEXT,
  created_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  last_used_at INTEGER,
  FOREIGN KEY (org_id, domain) REFERENCES sso_domains (org_id, domain) ON DELETE CASCADE
) STRICT;

INSERT INTO sso_connections_next (id, org_id, domain, name, protocol, enabled, require_sso, default_role, saml_entity_id,
    saml_sso_url, saml_certificates, oidc_issuer, oidc_client_id, oidc_client_secret, created_by, created_at, updated_at)
  SELECT c.id, c.org_id, v.domain, CASE c.protocol WHEN 'saml' THEN 'SAML' ELSE 'OpenID Connect' END, c.protocol,
    CASE WHEN v.domain IS NULL THEN 0 ELSE c.enabled END, c.require_sso, c.default_role, c.saml_entity_id, c.saml_sso_url,
    c.saml_certificates, c.oidc_issuer, c.oidc_client_id, c.oidc_client_secret, c.created_by, c.created_at, c.updated_at
  FROM sso_connections c
  LEFT JOIN (SELECT org_id, MIN(domain) AS domain FROM sso_domains WHERE verified_at IS NOT NULL
             GROUP BY org_id HAVING COUNT(*) = 1) v ON v.org_id = c.org_id;

-- "Require SSO" on an enabled connection becomes the organization's setting.
UPDATE orgs SET sso_required = 1
  WHERE EXISTS (SELECT 1 FROM sso_connections_next c WHERE c.org_id = orgs.id AND c.enabled = 1 AND c.require_sso = 1);

-- A pending sign-in also records the domain of the address typed on /sso and the provider's version when it started.
CREATE TABLE sso_requests_next (
  id_hash TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES sso_connections_next (id) ON DELETE CASCADE,
  domain TEXT,
  provider_version INTEGER NOT NULL DEFAULT 0,
  binding_hash TEXT NOT NULL,
  nonce TEXT,
  verifier TEXT,
  return_to TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;

INSERT INTO sso_requests_next (id_hash, connection_id, binding_hash, nonce, verifier, return_to, created_at, expires_at)
  SELECT id_hash, connection_id, binding_hash, nonce, verifier, return_to, created_at, expires_at FROM sso_requests;

-- The child first, so dropping the parent cascades to nothing.
DROP TABLE sso_requests;

DROP TABLE sso_connections;

-- SQLite rewrites sso_requests_next's reference to the renamed table.
ALTER TABLE sso_connections_next RENAME TO sso_connections;

ALTER TABLE sso_requests_next RENAME TO sso_requests;

CREATE INDEX sso_requests_by_expiry ON sso_requests (expires_at);

CREATE INDEX sso_requests_by_connection ON sso_requests (connection_id);

CREATE INDEX sso_connections_by_domain ON sso_connections (org_id, domain);

CREATE UNIQUE INDEX sso_connections_unique_name ON sso_connections (org_id, domain, name COLLATE NOCASE) WHERE domain IS NOT NULL;

-- Every deleted provider's id, organization deletion included, so Add never accepts an id an identity provider may
-- still hold.
CREATE TABLE sso_retired_connections (
  id TEXT PRIMARY KEY,
  retired_at INTEGER NOT NULL
) STRICT;

CREATE TRIGGER sso_connections_retire AFTER DELETE ON sso_connections BEGIN INSERT OR IGNORE INTO sso_retired_connections (id, retired_at) VALUES (OLD.id, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)); END;

-- A domain whose verification is cleared or changed in place loses its providers, so a domain verified again starts
-- with none.
CREATE TRIGGER sso_domains_unverified AFTER UPDATE OF verified_at ON sso_domains WHEN OLD.verified_at IS NOT NULL AND NEW.verified_at IS NOT OLD.verified_at BEGIN DELETE FROM sso_connections WHERE org_id = NEW.org_id AND domain = NEW.domain; END;

-- The provider, and its version, a code step waits on after single sign-on came through. The single sign-on code
-- steps waiting now are bound to their organization's one enabled connection (after the tie above).
ALTER TABLE mfa_challenges ADD COLUMN sso_connection_id TEXT REFERENCES sso_connections (id) ON DELETE CASCADE;
ALTER TABLE mfa_challenges ADD COLUMN sso_connection_version INTEGER NOT NULL DEFAULT 0;
UPDATE mfa_challenges SET sso_connection_id = (SELECT c.id FROM sso_connections c WHERE c.org_id = mfa_challenges.active_org_id AND c.enabled = 1)
  WHERE method = 'sso';
