-- One award per visit, always to the wallet of the guest who opened the bill.
CREATE TABLE reward_ledger (
  visit_id TEXT PRIMARY KEY REFERENCES visits (id),
  wallet_hash TEXT NOT NULL,
  food_paise INTEGER NOT NULL,
  points INTEGER NOT NULL CHECK (points >= 0),
  created_at INTEGER NOT NULL
);
CREATE INDEX reward_ledger_wallet ON reward_ledger (wallet_hash);

CREATE TABLE games (
  code TEXT PRIMARY KEY,
  x_member TEXT NOT NULL REFERENCES visit_members (id),
  o_member TEXT REFERENCES visit_members (id),
  board TEXT NOT NULL DEFAULT '---------' CHECK (length(board) = 9),
  current TEXT NOT NULL DEFAULT 'X' CHECK (current IN ('X', 'O')),
  winner TEXT CHECK (winner IS NULL OR winner IN ('X', 'O', 'draw')),
  revision INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX games_x ON games (x_member);
CREATE INDEX games_o ON games (o_member);

CREATE TABLE quizzes (
  code TEXT PRIMARY KEY,
  host_member TEXT NOT NULL REFERENCES visit_members (id),
  guest_member TEXT REFERENCES visit_members (id),
  questions TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX quizzes_host ON quizzes (host_member);
CREATE INDEX quizzes_guest ON quizzes (guest_member);

CREATE TABLE quiz_answers (
  code TEXT NOT NULL REFERENCES quizzes (code),
  round INTEGER NOT NULL,
  player TEXT NOT NULL CHECK (player IN ('host', 'guest')),
  answer INTEGER NOT NULL,
  correct INTEGER NOT NULL CHECK (correct IN (0, 1)),
  PRIMARY KEY (code, round, player)
);
