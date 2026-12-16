ALTER TABLE nt_items ADD COLUMN seen_at BIGINT;

ALTER TABLE nt_items ADD COLUMN dismissed_at BIGINT;

ALTER TABLE nt_items ADD COLUMN retired_at BIGINT;

UPDATE nt_items SET seen_at = read_at WHERE read_at IS NOT NULL;

ALTER TABLE nt_deliveries ADD COLUMN stop_on TEXT NOT NULL DEFAULT ',dismissed,read,resolved,retired,';

UPDATE nt_deliveries SET stop_on = ',dismissed,resolved,retired,' WHERE unless_read = 0;
