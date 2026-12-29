-- Booking rules are one versioned document so two staff edits cannot silently overwrite each other.
CREATE TABLE reservation_policy (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL,
  policy TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE reservations (
  id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  guests INTEGER NOT NULL CHECK (guests BETWEEN 1 AND 100),
  day TEXT NOT NULL,
  start_minute INTEGER NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  duration INTEGER NOT NULL,
  buffer INTEGER NOT NULL,
  table_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('pending', 'confirmed', 'seated', 'completed', 'cancelled', 'rejected', 'no-show')
  ),
  revision INTEGER NOT NULL DEFAULT 1,
  email_status TEXT NOT NULL DEFAULT 'not-sent',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX reservations_day ON reservations (day, start_minute);
CREATE INDEX reservations_status ON reservations (status, day);

-- Each table is divided into five-minute cells. The primary key makes a double booking impossible:
-- a booking claims every cell of its visit and buffer in one write, or nothing at all.
CREATE TABLE table_occupancy (
  table_id TEXT NOT NULL,
  cell INTEGER NOT NULL,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('reservation', 'closure', 'waitlist')),
  owner_id TEXT NOT NULL,
  PRIMARY KEY (table_id, cell)
) WITHOUT ROWID;
CREATE INDEX table_occupancy_owner ON table_occupancy (owner_id);

CREATE TABLE reservation_events (
  id TEXT PRIMARY KEY,
  reservation_id TEXT NOT NULL REFERENCES reservations (id),
  actor TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX reservation_events_target ON reservation_events (reservation_id, created_at);
