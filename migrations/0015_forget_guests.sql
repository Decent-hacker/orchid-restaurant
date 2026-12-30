-- Names, numbers and notes are removed some days after a visit, once the restaurant has decided how many.
ALTER TABLE visits ADD COLUMN cleared_at INTEGER;
CREATE INDEX visits_not_cleared ON visits (created_at) WHERE cleared_at IS NULL;
CREATE INDEX visit_members_diner ON visit_members (diner_id) WHERE diner_id IS NOT NULL;
