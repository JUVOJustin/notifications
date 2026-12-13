CREATE TABLE IF NOT EXISTS nt_members (
  tenant TEXT NOT NULL,
  context_id TEXT NOT NULL,
  subscription_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  routes TEXT NOT NULL,
  PRIMARY KEY (tenant, context_id, subscription_id, owner_id)
);

CREATE TABLE IF NOT EXISTS nt_choices (
  tenant TEXT NOT NULL,
  context_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  subscription_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  PRIMARY KEY (tenant, context_id, owner_id, subscription_id, channel)
);

CREATE TABLE IF NOT EXISTS nt_item_subscriptions (
  tenant TEXT NOT NULL,
  item_id TEXT NOT NULL,
  context_id TEXT NOT NULL,
  subscription_id TEXT NOT NULL,
  PRIMARY KEY (tenant, item_id),
  FOREIGN KEY (tenant, item_id) REFERENCES nt_items (tenant, id)
);

CREATE INDEX IF NOT EXISTS nt_items_by_subscription ON nt_item_subscriptions (tenant, context_id, subscription_id, item_id);
