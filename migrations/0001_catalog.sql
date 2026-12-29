-- Imported catalogue. Re-running the import updates these rows and never touches dish_overrides.
CREATE TABLE dishes (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  section TEXT NOT NULL,
  description TEXT NOT NULL,
  price_paise INTEGER NOT NULL CHECK (price_paise > 0),
  half_price_paise INTEGER CHECK (half_price_paise IS NULL OR half_price_paise > 0),
  veg INTEGER NOT NULL CHECK (veg IN (0, 1)),
  spice TEXT NOT NULL,
  station TEXT NOT NULL,
  allergens TEXT NOT NULL DEFAULT '[]',
  dietary_note TEXT,
  image TEXT,
  image_label TEXT,
  image_source_url TEXT,
  imported_at TEXT NOT NULL
);
CREATE INDEX dishes_position ON dishes (position);

-- Where each listed price came from, one row per dish and import date.
CREATE TABLE price_references (
  dish_id TEXT NOT NULL REFERENCES dishes (id),
  imported_at TEXT NOT NULL,
  price_paise INTEGER NOT NULL,
  source_label TEXT NOT NULL,
  source_url TEXT NOT NULL,
  PRIMARY KEY (dish_id, imported_at)
);

-- Staff settings win over the import. half_price_paise is NULL when the half portion is switched off.
CREATE TABLE dish_overrides (
  dish_id TEXT PRIMARY KEY REFERENCES dishes (id),
  price_paise INTEGER NOT NULL CHECK (price_paise > 0),
  half_price_paise INTEGER CHECK (half_price_paise IS NULL OR half_price_paise > 0),
  available INTEGER NOT NULL DEFAULT 1 CHECK (available IN (0, 1)),
  addon_dish_id TEXT REFERENCES dishes (id),
  addon_price_paise INTEGER CHECK (addon_price_paise IS NULL OR addon_price_paise > 0),
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  CHECK ((addon_dish_id IS NULL) = (addon_price_paise IS NULL)),
  CHECK (addon_dish_id IS NULL OR addon_dish_id <> dish_id)
);
