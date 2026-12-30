-- The daily clean-up finds what is old by itself, and reads nothing it has already cleared.
CREATE INDEX diners_age ON diners (created_at);
CREATE INDEX reservations_named ON reservations (day) WHERE phone <> '';
CREATE INDEX waitlist_named ON waitlist (updated_at) WHERE phone <> '';

-- Removing a guest or a visit looks here for whatever still points at it.
CREATE INDEX diner_passes_diner ON diner_passes (diner_id);
CREATE INDEX join_requests_diner ON join_requests (diner_id);
CREATE INDEX join_requests_visit ON join_requests (visit_id);
CREATE INDEX guest_issues_visit ON guest_issues (visit_id);
