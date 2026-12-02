CREATE TABLE IF NOT EXISTS toy_battle_rooms (
 code text PRIMARY KEY,
 snapshot jsonb NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
