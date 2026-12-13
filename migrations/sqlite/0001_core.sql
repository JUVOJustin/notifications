CREATE TABLE IF NOT EXISTS nt_versions (
  tenant TEXT PRIMARY KEY,
  revision BIGINT NOT NULL,
  valid INTEGER NOT NULL CONSTRAINT nt_revision_conflict CHECK (valid = 1)
);

CREATE TABLE IF NOT EXISTS nt_events (
  tenant TEXT NOT NULL,
  event_id TEXT NOT NULL,
  type_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (tenant, event_id)
);

CREATE TABLE IF NOT EXISTS nt_items (
  tenant TEXT NOT NULL,
  id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  audience TEXT NOT NULL CHECK (audience IN ('user', 'shared')),
  owner_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  content TEXT,
  group_key TEXT,
  created_at BIGINT NOT NULL,
  read_at BIGINT,
  resolved_at BIGINT,
  PRIMARY KEY (tenant, id),
  UNIQUE (tenant, event_id, audience, owner_id),
  FOREIGN KEY (tenant, event_id) REFERENCES nt_events (tenant, event_id)
);

CREATE INDEX IF NOT EXISTS nt_inbox ON nt_items (tenant, audience, owner_id, created_at, id);

CREATE TABLE IF NOT EXISTS nt_preferences (
  tenant TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  type_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  PRIMARY KEY (tenant, owner_id, type_id, channel)
);

CREATE TABLE IF NOT EXISTS nt_batches (
  tenant TEXT NOT NULL,
  id TEXT NOT NULL,
  series TEXT NOT NULL,
  group_id TEXT,
  closes_at BIGINT NOT NULL,
  due_at BIGINT NOT NULL,
  interval_ms BIGINT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'sending', 'accepted', 'failed', 'unknown', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  attempt_id TEXT,
  message_id TEXT,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (tenant, id)
);

CREATE INDEX IF NOT EXISTS nt_due ON nt_batches (tenant, status, due_at, id);

CREATE INDEX IF NOT EXISTS nt_series ON nt_batches (tenant, series, status, closes_at);

CREATE TABLE IF NOT EXISTS nt_deliveries (
  tenant TEXT NOT NULL,
  id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  unless_read INTEGER NOT NULL CHECK (unless_read IN (0, 1)),
  cancelled TEXT,
  stop_retry TEXT,
  PRIMARY KEY (tenant, id),
  UNIQUE (tenant, item_id, channel, thread_id),
  FOREIGN KEY (tenant, item_id) REFERENCES nt_items (tenant, id),
  FOREIGN KEY (tenant, batch_id) REFERENCES nt_batches (tenant, id)
);

CREATE INDEX IF NOT EXISTS nt_batch_items ON nt_deliveries (tenant, batch_id, cancelled);

CREATE TABLE IF NOT EXISTS nt_feedback (
  tenant TEXT NOT NULL,
  feedback_id TEXT NOT NULL,
  delivery_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  observed_at BIGINT NOT NULL,
  details TEXT,
  PRIMARY KEY (tenant, feedback_id),
  FOREIGN KEY (tenant, delivery_id) REFERENCES nt_deliveries (tenant, id)
);

CREATE INDEX IF NOT EXISTS nt_feedback_delivery ON nt_feedback (tenant, delivery_id, observed_at);

CREATE TABLE IF NOT EXISTS nt_chat_subscriptions (
  namespace TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  PRIMARY KEY (namespace, thread_id)
);

CREATE TABLE IF NOT EXISTS nt_chat_locks (
  namespace TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  token TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  PRIMARY KEY (namespace, thread_id)
);

CREATE INDEX IF NOT EXISTS nt_chat_locks_expiry ON nt_chat_locks (namespace, expires_at);

CREATE TABLE IF NOT EXISTS nt_chat_cache (
  namespace TEXT NOT NULL,
  cache_key TEXT NOT NULL,
  payload TEXT NOT NULL,
  expires_at BIGINT,
  PRIMARY KEY (namespace, cache_key)
);

CREATE INDEX IF NOT EXISTS nt_chat_cache_expiry ON nt_chat_cache (namespace, expires_at);

CREATE TABLE IF NOT EXISTS nt_chat_streams (
  namespace TEXT NOT NULL,
  kind TEXT NOT NULL,
  stream_key TEXT NOT NULL,
  last_position BIGINT NOT NULL,
  PRIMARY KEY (namespace, kind, stream_key)
);

CREATE TABLE IF NOT EXISTS nt_chat_items (
  namespace TEXT NOT NULL,
  kind TEXT NOT NULL,
  stream_key TEXT NOT NULL,
  item_position BIGINT NOT NULL,
  payload TEXT NOT NULL,
  expires_at BIGINT,
  PRIMARY KEY (namespace, kind, stream_key, item_position)
);

CREATE INDEX IF NOT EXISTS nt_chat_items_expiry ON nt_chat_items (namespace, expires_at);
