import type {
  Audience,
  Delivery,
  DeliveryStatus,
  Feedback,
  Json,
  Observation,
} from "./contracts.js";
import { digestWindow } from "./digests.js";
import { change } from "./runtime.js";
import type { Context } from "./runtime.js";
import type { SqlValue } from "./storage.js";
import { encode, integer, key, sql } from "./values.js";

export interface DeliveryFilter {
  eventId?: string;
  status?: DeliveryStatus;
  limit?: number;
}

interface DeliveryRow {
  id: string;
  event_id: string;
  item_id: string;
  channel: string;
  batch_id: string;
  status: DeliveryStatus;
  cancelled: string | null;
  due_at: number;
  closes_at: number | string;
  digest_minutes: number | null;
  attempts: number;
  message_id: string | null;
  updated_at: number;
}

const owner = (target: Audience) => {
  if (target.kind !== "user" && target.kind !== "shared") {
    throw new TypeError("Invalid target kind");
  }

  return [target.kind, key(target.id)];
};

const deliveryJoin = `FROM nt_deliveries d JOIN nt_items i ON i.tenant = d.tenant AND i.id = d.item_id
  JOIN nt_batches b ON d.tenant = b.tenant AND b.id = d.batch_id`;

const audience = "i.tenant = ? AND i.audience = ? AND i.owner_id = ?";

const status =
  "CASE WHEN d.cancelled IS NULL THEN b.status ELSE 'cancelled' END";

export const deliveries = async (
  ctx: Context,
  target: Audience,
  filter: DeliveryFilter = {}
) => {
  const params: SqlValue[] = [ctx.tenant, ...owner(target)];
  const conditions = [audience];

  if (filter.eventId !== undefined) {
    conditions.push("i.event_id = ?");
    params.push(key(filter.eventId));
  }

  if (filter.status !== undefined) {
    conditions.push(`${status} = ?`);
    params.push(filter.status);
  }

  params.push(integer(filter.limit ?? 100, "delivery limit", 1, 500));

  const rows = await ctx.db.query<DeliveryRow>(
    `SELECT d.id,i.event_id,i.id AS item_id,d.channel,d.batch_id,${status} AS status,
     d.cancelled,b.due_at,b.closes_at,b.digest_minutes,b.attempts,b.message_id,b.updated_at ${deliveryJoin}
     WHERE ${conditions.join(" AND ")} ORDER BY i.created_at DESC,d.id LIMIT ?`,
    params
  );

  return rows.map((row) => {
    const delivery: Delivery = {
      id: row.id,
      itemId: row.item_id,
      eventId: row.event_id,
      channel: row.channel,
      batchId: row.batch_id,
      status: row.status,
      cancelled: row.cancelled,
      dueAt: Number(row.due_at),
      attempts: row.attempts,
      messageId: row.cancelled ? null : row.message_id,
      updatedAt: Number(row.updated_at),
    };

    if (row.digest_minutes !== null) {
      delivery.digest = digestWindow(row.digest_minutes, row.closes_at);
    }

    return delivery;
  });
};

export const recordFeedback = async (
  ctx: Context,
  target: Audience,
  event: Feedback
) => {
  const { tenant } = ctx;
  const observedAt = ctx.now();
  const id = key(event.id, "feedback ID");
  const actorId = key(event.actorId, "actor ID");
  const kind = key(event.kind, "feedback kind");
  const { deliveryId, details } = event;

  const recorded = await change(ctx, async (statements) => {
    const [delivery] = await ctx.db.query(
      `SELECT d.id ${deliveryJoin} WHERE ${audience} AND d.id = ? AND d.cancelled IS NULL
       AND b.status IN ('accepted','unknown','sending')`,
      [tenant, ...owner(target), key(deliveryId)]
    );

    if (!delivery) {
      throw new Error("No matching delivery for this target");
    }

    const [previous] = await ctx.db.query(
      "SELECT feedback_id FROM nt_feedback WHERE tenant = ? AND feedback_id = ?",
      [tenant, id]
    );

    if (previous) {
      return false;
    }

    statements.push(
      sql(
        `INSERT INTO nt_feedback (tenant,feedback_id,delivery_id,actor_id,kind,observed_at,details) VALUES (?,?,?,?,?,?,?)`,
        tenant,
        id,
        deliveryId,
        actorId,
        kind,
        observedAt,
        details === undefined ? null : encode(details)
      )
    );

    return true;
  });

  if (recorded) {
    await ctx.onFeedback?.({ ...event, target, tenant, observedAt });
  }

  return recorded;
};

interface FeedbackRow {
  feedback_id: string;
  actor_id: string;
  kind: string;
  observed_at: number;
  details: string | null;
}

export const feedback = async (
  ctx: Context,
  target: Audience,
  deliveryId: string
) => {
  const rows = await ctx.db.query<FeedbackRow>(
    `SELECT f.feedback_id,f.actor_id,f.kind,f.observed_at,f.details ${deliveryJoin}
     JOIN nt_feedback f ON f.tenant = d.tenant AND f.delivery_id = d.id
     WHERE ${audience} AND d.id = ? ORDER BY f.observed_at, f.feedback_id`,
    [ctx.tenant, ...owner(target), key(deliveryId)]
  );

  return rows.map<Observation>((row) => ({
    target,
    tenant: ctx.tenant,
    id: row.feedback_id,
    actorId: row.actor_id,
    kind: row.kind,
    observedAt: Number(row.observed_at),
    deliveryId,
    // SAFETY: details only contains JSON serialized by recordFeedback.
    details:
      row.details === null ? undefined : (JSON.parse(row.details) as Json),
  }));
};
