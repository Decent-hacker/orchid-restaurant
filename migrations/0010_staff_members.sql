-- One sign-in for each person on the team. Only the hash of their key is stored.
CREATE TABLE staff_members (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  key_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  removed_at INTEGER
);
CREATE UNIQUE INDEX staff_members_name ON staff_members (name COLLATE NOCASE) WHERE removed_at IS NULL;

-- Empty for a sign-in with the main key.
-- No foreign key here: a backup writes staff_sessions before staff_members, and could then not be loaded again.
ALTER TABLE staff_sessions ADD COLUMN member_id TEXT;

CREATE INDEX staff_audit_time ON staff_audit (created_at);
CREATE INDEX reservation_events_time ON reservation_events (created_at);
