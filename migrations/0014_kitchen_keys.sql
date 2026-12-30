-- What a person's own key opens: the whole service desk, or only the kitchen screen.
ALTER TABLE staff_members ADD COLUMN role TEXT NOT NULL DEFAULT 'full' CHECK (role IN ('full', 'kitchen'));
