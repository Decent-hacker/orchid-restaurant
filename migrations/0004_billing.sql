CREATE TABLE bill_shares (
  id TEXT PRIMARY KEY,
  visit_id TEXT NOT NULL REFERENCES visits (id),
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  amount_paise INTEGER NOT NULL CHECK (amount_paise >= 0),
  method TEXT CHECK (method IS NULL OR method IN ('cash', 'bank', 'razorpay')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'requested', 'pending', 'paid')),
  reference TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  paid_at INTEGER,
  UNIQUE (visit_id, position)
);

-- Which guest pays for which line when a bill is split by dish. A line has one payer.
CREATE TABLE share_lines (
  line_id TEXT PRIMARY KEY REFERENCES order_lines (id),
  share_id TEXT NOT NULL REFERENCES bill_shares (id)
);

-- Checkouts opened with the online provider.
CREATE TABLE payment_orders (
  id TEXT PRIMARY KEY,
  visit_id TEXT NOT NULL REFERENCES visits (id),
  share_id TEXT REFERENCES bill_shares (id),
  provider_order_id TEXT UNIQUE,
  provider_payment_id TEXT UNIQUE,
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL CHECK (status IN ('opening', 'created', 'paid', 'failed', 'expired')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX payment_orders_one_active
  ON payment_orders (visit_id, COALESCE(share_id, '')) WHERE status IN ('opening', 'created');

-- Every provider delivery, kept so a replay is recognised and mismatches can be reviewed.
CREATE TABLE payment_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  provider_order_id TEXT,
  provider_payment_id TEXT,
  outcome TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  reviewed_at INTEGER
);

-- Money accepted. One row per bill, or one per share of a split bill.
CREATE TABLE settlements (
  id TEXT PRIMARY KEY,
  visit_id TEXT NOT NULL REFERENCES visits (id),
  share_id TEXT REFERENCES bill_shares (id),
  amount_paise INTEGER NOT NULL CHECK (amount_paise >= 0),
  method TEXT NOT NULL CHECK (method IN ('cash', 'bank', 'razorpay')),
  provider_payment_id TEXT UNIQUE,
  confirmed_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX settlements_once ON settlements (visit_id, COALESCE(share_id, ''));

CREATE TABLE receipts (
  visit_id TEXT PRIMARY KEY REFERENCES visits (id),
  number TEXT NOT NULL UNIQUE,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE reviews (
  visit_id TEXT NOT NULL REFERENCES visits (id),
  member_id TEXT NOT NULL REFERENCES visit_members (id),
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '' CHECK (length(comment) <= 1000),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (visit_id, member_id)
);
