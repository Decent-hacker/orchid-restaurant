-- The secret inside each table's QR code. A new bill needs it, so nobody can order for a table from outside.
-- The codes themselves are made by the server when staff first open the desk.
CREATE TABLE table_codes (
  table_number INTEGER PRIMARY KEY CHECK (table_number BETWEEN 1 AND 12),
  code TEXT NOT NULL,
  changed_at INTEGER NOT NULL
);
