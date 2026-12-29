-- One visit is one bill. Two visits can be open at the same table.
CREATE TABLE visits (
  id TEXT PRIMARY KEY,
  table_number INTEGER NOT NULL CHECK (table_number BETWEEN 1 AND 12),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'closed')),
  payment_requested INTEGER NOT NULL DEFAULT 0 CHECK (payment_requested IN (0, 1)),
  payment_method TEXT CHECK (payment_method IS NULL OR payment_method IN ('cash', 'razorpay', 'split')),
  tip_paise INTEGER NOT NULL DEFAULT 0 CHECK (tip_paise >= 0),
  tax_paise INTEGER NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  split_count INTEGER NOT NULL DEFAULT 1 CHECK (split_count BETWEEN 1 AND 12),
  split_lock TEXT,
  created_at INTEGER NOT NULL,
  paid_at INTEGER,
  closed_at INTEGER
);
CREATE INDEX visits_status ON visits (status, table_number);

-- Phones that may act on a visit. Only the token hash is stored.
CREATE TABLE visit_members (
  id TEXT PRIMARY KEY,
  visit_id TEXT NOT NULL REFERENCES visits (id),
  role TEXT NOT NULL CHECK (role IN ('host', 'guest')),
  token_hash TEXT NOT NULL UNIQUE,
  wallet_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX visit_members_visit ON visit_members (visit_id);

CREATE TABLE visit_invites (
  visit_id TEXT PRIMARY KEY REFERENCES visits (id),
  code_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  visit_id TEXT NOT NULL REFERENCES visits (id),
  member_id TEXT NOT NULL REFERENCES visit_members (id),
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'cooking', 'ready', 'served', 'cancelled')),
  total_paise INTEGER NOT NULL CHECK (total_paise >= 0),
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  estimated_ready_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (visit_id, idempotency_key)
);
CREATE INDEX orders_visit ON orders (visit_id, created_at);
CREATE INDEX orders_status ON orders (status);

-- Names and prices are copied at purchase, so later menu edits never change an old bill.
CREATE TABLE order_lines (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders (id),
  position INTEGER NOT NULL,
  dish_id TEXT NOT NULL,
  name TEXT NOT NULL,
  station TEXT NOT NULL,
  portion TEXT NOT NULL CHECK (portion IN ('full', 'half')),
  spice TEXT NOT NULL CHECK (spice IN ('none', 'mild', 'medium', 'hot')),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  unit_price_paise INTEGER NOT NULL CHECK (unit_price_paise > 0),
  addon_dish_id TEXT,
  addon_station TEXT,
  addon_price_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL CHECK (total_paise = quantity * unit_price_paise),
  UNIQUE (order_id, position)
);
