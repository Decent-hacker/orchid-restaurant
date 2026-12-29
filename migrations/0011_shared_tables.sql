-- Several guests at one table, each with their own phone, on one bill.

-- A guest who proved a mobile number. The number stays here: other guests never receive it.
CREATE TABLE diners (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

-- A browser that proved a number, so the same guest is not asked again on the next visit. Only the hash is stored.
CREATE TABLE diner_passes (
  token_hash TEXT PRIMARY KEY,
  diner_id TEXT NOT NULL REFERENCES diners (id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE phone_codes (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX phone_codes_phone ON phone_codes (phone, created_at);

-- Bills opened before this change keep shared = 0, so a table that already has two open bills still migrates.
ALTER TABLE visits ADD COLUMN shared INTEGER NOT NULL DEFAULT 0 CHECK (shared IN (0, 1));
CREATE UNIQUE INDEX visits_one_open ON visits (table_number) WHERE status = 'open' AND shared = 1;

ALTER TABLE visit_members ADD COLUMN name TEXT NOT NULL DEFAULT '' CHECK (length(name) <= 40);
-- diners.id, without a foreign key: a backup writes visit_members before diners, and could then not be loaded again.
ALTER TABLE visit_members ADD COLUMN diner_id TEXT;
ALTER TABLE visit_members ADD COLUMN seen_at INTEGER;
CREATE UNIQUE INDEX visit_members_one_phone ON visit_members (visit_id, diner_id) WHERE diner_id IS NOT NULL;
CREATE UNIQUE INDEX visit_members_one_host ON visit_members (visit_id) WHERE role = 'host';

-- Someone who scanned a table that is already taken. The token starts to work only when the request is accepted.
CREATE TABLE join_requests (
  id TEXT PRIMARY KEY,
  visit_id TEXT NOT NULL REFERENCES visits (id),
  diner_id TEXT NOT NULL REFERENCES diners (id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  token_hash TEXT NOT NULL UNIQUE,
  wallet_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'accepted', 'declined')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by TEXT
);
CREATE UNIQUE INDEX join_requests_one_waiting ON join_requests (visit_id, diner_id) WHERE status = 'waiting';
CREATE INDEX join_requests_status ON join_requests (status, expires_at);
