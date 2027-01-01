-- The key accounts are matched by (.github/hosting/DESIGN.md §5.1 and §7): users.email_key is the address with an
-- internationalized domain in punycode (emailKey, src/owner-domain.ts), beside the address as stored, which stays what
-- the apps receive. So `ida@bücher.example` and `ida@xn--bcher-kva.example` reach one confirmed account, and SCIM sees
-- a member in either spelling.
--
-- SQL can't write punycode, so this keys every row whose domain is printable ASCII, which is its own key (emailKey's
-- first rule: such a domain is never parsed). The rest, and rows the previous release writes while this one deploys,
-- are keyed by the gateway (fillEmailKeys, src/db/users.ts), after state-changing requests and every five minutes. A
-- write that would create or confirm an account beside a row of the same local part that has no key yet waits for it.
--
-- The index isn't unique: two confirmed accounts may already hold one key (two spellings of one address), and SQL
-- can't tell which to keep. From this release on, no new confirmed account joins a key a confirmed account holds; the
-- statements that confirm or insert accounts check it. The previous release never reads the column, and its inserts
-- name their columns, so it keeps working against this schema.
ALTER TABLE users ADD COLUMN email_key TEXT;
UPDATE users SET email_key = email WHERE substr(email, instr(email, '@') + 1) NOT GLOB '*[^ -~]*';
CREATE INDEX users_by_email_key ON users (email_key);
