ALTER TABLE aliases
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_aliases_user_expires_at
  ON aliases(user_id, expires_at)
  WHERE expires_at IS NOT NULL;
