-- The staff desk and every guest's phone ask for news every few seconds. With these, one request reads as little
-- after a year as on the first day.

-- Everything settled so far, as one number. `through` is the last payment already counted. Later ones are added when
-- the number is read, and all of it is counted again once a day.
CREATE TABLE settled_total (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  amount_paise INTEGER NOT NULL,
  through INTEGER NOT NULL
);
INSERT INTO settled_total SELECT 1, COALESCE(SUM(amount_paise), 0), COALESCE(MAX(rowid), 0) FROM settlements;

-- Only what still waits for somebody.
CREATE INDEX visits_paid ON visits (paid_at) WHERE status = 'paid';
CREATE INDEX payment_events_waiting ON payment_events (received_at) WHERE outcome = 'needs_review' AND reviewed_at IS NULL;

CREATE INDEX payment_orders_visit ON payment_orders (visit_id);
CREATE INDEX bill_shares_reference ON bill_shares (UPPER(REPLACE(REPLACE(REPLACE(reference, ' ', ''), '-', ''), '/', ''))) WHERE method = 'bank';
CREATE INDEX table_occupancy_cell ON table_occupancy (cell, owner_id);
CREATE INDEX diner_passes_expiry ON diner_passes (expires_at);
CREATE INDEX phone_codes_time ON phone_codes (created_at);
CREATE INDEX staff_sessions_member ON staff_sessions (member_id);

-- Taking a split back looks here for each share.
CREATE INDEX share_lines_share ON share_lines (share_id);
CREATE INDEX settlements_share ON settlements (share_id) WHERE share_id IS NOT NULL;
CREATE INDEX payment_orders_share ON payment_orders (share_id) WHERE share_id IS NOT NULL;
