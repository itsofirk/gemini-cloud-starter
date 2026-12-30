CREATE TABLE IF NOT EXISTS app_state (
  app_slug TEXT NOT NULL,
  id TEXT NOT NULL,
  payload TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (app_slug, id)
);
