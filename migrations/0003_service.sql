-- One ticket per cooking station, created only when staff accept an order.
CREATE TABLE station_tickets (
  order_id TEXT NOT NULL REFERENCES orders (id),
  station TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'cooking' CHECK (state IN ('cooking', 'ready')),
  created_at INTEGER NOT NULL,
  ready_at INTEGER,
  PRIMARY KEY (order_id, station)
);

CREATE TABLE service_requests (
  id TEXT PRIMARY KEY,
  visit_id TEXT NOT NULL REFERENCES visits (id),
  kind TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  created_at INTEGER NOT NULL,
  acknowledged_at INTEGER,
  resolved_at INTEGER,
  resolved_by TEXT
);
CREATE INDEX service_requests_visit ON service_requests (visit_id, created_at);
-- A second tap while a request is waiting returns the same request.
CREATE UNIQUE INDEX service_requests_one_open ON service_requests (visit_id, kind) WHERE status = 'open';
