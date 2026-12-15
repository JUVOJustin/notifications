ALTER TABLE nt_batches ADD COLUMN digest_minutes INTEGER CHECK (digest_minutes > 0);

CREATE TABLE nt_digest_choices (
  tenant TEXT NOT NULL,
  context_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  interval_minutes INTEGER NOT NULL CHECK (interval_minutes >= 0),
  PRIMARY KEY (tenant, context_id, owner_id, channel)
);
