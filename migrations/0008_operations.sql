-- Later local features. Every change adds a column or a table, so earlier records are untouched.
ALTER TABLE reservations ADD COLUMN occasion TEXT NOT NULL DEFAULT '';
ALTER TABLE reservations ADD COLUMN seating TEXT NOT NULL DEFAULT '';
ALTER TABLE reservations ADD COLUMN arrival_hash TEXT;
ALTER TABLE reservations ADD COLUMN arrived_at INTEGER;
CREATE UNIQUE INDEX reservations_arrival ON reservations (arrival_hash) WHERE arrival_hash IS NOT NULL;

-- One table closed for part of one day. Its cells sit in table_occupancy beside bookings and holds.
CREATE TABLE table_closures (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL,
  day TEXT NOT NULL,
  start_minute INTEGER NOT NULL,
  end_minute INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  lifted_at INTEGER,
  CHECK (end_minute > start_minute)
);
CREATE INDEX table_closures_day ON table_closures (day);

CREATE TABLE waitlist (
  id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  guests INTEGER NOT NULL CHECK (guests BETWEEN 1 AND 100),
  seating TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('waiting', 'offered', 'seated', 'completed', 'expired', 'left')),
  table_id TEXT,
  offer_expires_at INTEGER,
  joined_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);
CREATE INDEX waitlist_status ON waitlist (status, joined_at);

-- Dishes chosen before arrival. Not an order: no bill, no payment and no kitchen ticket refers to it.
CREATE TABLE preorders (
  reservation_id TEXT PRIMARY KEY REFERENCES reservations (id),
  status TEXT NOT NULL CHECK (status IN ('submitted', 'approved', 'rejected', 'handed-off', 'cancelled')),
  staff_note TEXT NOT NULL DEFAULT '',
  save_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE preorder_lines (
  reservation_id TEXT NOT NULL REFERENCES preorders (reservation_id),
  position INTEGER NOT NULL,
  dish_id TEXT NOT NULL,
  name TEXT NOT NULL,
  portion TEXT NOT NULL,
  spice TEXT NOT NULL,
  note TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  unit_price_paise INTEGER NOT NULL,
  PRIMARY KEY (reservation_id, position)
);

-- Private to the phone that sent it and to staff. Other guests at the table do not see it.
CREATE TABLE guest_issues (
  id TEXT PRIMARY KEY,
  visit_id TEXT NOT NULL REFERENCES visits (id),
  member_id TEXT NOT NULL REFERENCES visit_members (id),
  category TEXT NOT NULL,
  message TEXT NOT NULL CHECK (length(message) <= 500),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  handled_by TEXT
);
CREATE INDEX guest_issues_member ON guest_issues (member_id, created_at);
CREATE INDEX guest_issues_status ON guest_issues (status, created_at);
