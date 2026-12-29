-- Guests who left without paying. Their bill stays open until it is paid, but the table is free for the next guests.
ALTER TABLE visits ADD COLUMN left_at INTEGER;
DROP INDEX visits_one_open;
CREATE UNIQUE INDEX visits_one_open ON visits (table_number) WHERE status = 'open' AND shared = 1 AND left_at IS NULL;
