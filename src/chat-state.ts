import { Message } from "chat";
import type { Lock, QueueEntry, SerializedMessage, StateAdapter } from "chat";

import type { Database, Statement } from "./storage.js";

type Stream = readonly [namespace: string, kind: "list" | "queue", key: string];

interface StoredEntry {
  enqueuedAt: number;
  expiresAt: number;
  message: SerializedMessage;
  userKey?: string;
}

interface Payload {
  payload: string;
}

const streamFilter = "namespace = ? AND kind = ? AND stream_key = ?";
const live = "(expires_at IS NULL OR expires_at > ?)";
const depthQuery = `SELECT COUNT(*) AS depth FROM nt_chat_items WHERE ${streamFilter} AND ${live}`;

const cacheWrite = `INSERT INTO nt_chat_cache (namespace, cache_key, payload, expires_at)
  VALUES (?, ?, ?, ?) ON CONFLICT (namespace, cache_key) DO UPDATE
  SET payload = excluded.payload, expires_at = excluded.expires_at`;

const positive = (value: number, label: string) => {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive safe integer`);
  }

  return value;
};

const expiration = (now: number, ttlMs?: number) => {
  if (ttlMs === undefined) {
    return null;
  }

  return positive(now + positive(ttlMs, "TTL"), "Expiry");
};

const encode = <T>(value: T) => {
  const serialized = JSON.stringify(value);

  if (serialized === undefined) {
    throw new TypeError("Chat state requires JSON-serializable values");
  }

  return serialized;
};

const decodeEntry = (payload: string) => {
  const stored: StoredEntry = JSON.parse(payload);
  const message = Message.fromJSON(stored.message);
  message.userKey = stored.userKey;

  return {
    enqueuedAt: stored.enqueuedAt,
    expiresAt: stored.expiresAt,
    message,
  };
};

// The first statement serializes changes to one stream. Each batch executes in
// one transaction, including the trim and the queue depth returned to Chat.
const reserve = (stream: Stream, now: number) =>
  [
    {
      sql: `INSERT INTO nt_chat_streams (namespace, kind, stream_key, last_position)
        VALUES (?, ?, ?, 1) ON CONFLICT (namespace, kind, stream_key) DO UPDATE
        SET last_position = nt_chat_streams.last_position + 1`,
      params: stream,
    },
    {
      sql: `DELETE FROM nt_chat_items WHERE ${streamFilter} AND expires_at <= ?`,
      params: [...stream, now],
    },
  ] satisfies Statement[];

const append = (
  stream: Stream,
  payload: string,
  expiresAt: number | null,
  limit?: number
) => {
  const writes: Statement[] = [
    {
      sql: `INSERT INTO nt_chat_items (namespace, kind, stream_key, item_position, payload, expires_at)
        SELECT namespace, kind, stream_key, last_position, ?, ?
        FROM nt_chat_streams WHERE ${streamFilter}`,
      params: [payload, expiresAt, ...stream],
    },
  ];

  if (limit !== undefined) {
    writes.push({
      sql: `DELETE FROM nt_chat_items WHERE ${streamFilter}
        AND item_position <= (SELECT item_position FROM nt_chat_items
          WHERE ${streamFilter} ORDER BY item_position DESC LIMIT 1 OFFSET ?)`,
      params: [...stream, ...stream, positive(limit, "Stream limit")],
    });
  }

  return writes;
};

const cleanupStatements = (namespace: string, limit: number) => {
  const now = Date.now();

  const expiring = [
    ["nt_chat_cache", "cache_key"],
    ["nt_chat_locks", "thread_id"],
    ["nt_chat_items", "kind, stream_key, item_position"],
  ] as const;

  const expired: Statement[] = expiring.map(([table, key]) => ({
    sql: `DELETE FROM ${table} WHERE namespace = ? AND expires_at <= ? AND (${key}) IN
      (SELECT ${key} FROM ${table}
        WHERE namespace = ? AND expires_at <= ? ORDER BY expires_at LIMIT ?)
        RETURNING 1 AS removed`,
    params: [namespace, now, namespace, now, limit],
  }));

  const streams = {
    sql: `DELETE FROM nt_chat_streams WHERE namespace = ? AND
      (kind, stream_key, last_position) IN (SELECT s.kind, s.stream_key, s.last_position
        FROM nt_chat_streams s WHERE s.namespace = ? AND NOT EXISTS
          (SELECT 1 FROM nt_chat_items i WHERE i.namespace = s.namespace
            AND i.kind = s.kind AND i.stream_key = s.stream_key)
        LIMIT ?) RETURNING 1 AS removed`,
    params: [namespace, namespace, limit],
  } satisfies Statement;

  return { expired, streams };
};

export interface ChatState extends StateAdapter {
  /** Remove up to limit expired or empty records per table in this namespace. */
  cleanup: (limit?: number) => Promise<number>;
}

/** Chat SDK state on the host's migrated database. The host retains its connection. */
export const createChatState: (
  database: Database,
  namespace?: string
) => ChatState = (database, namespace = "default") => {
  let connected = false;

  const db = () => {
    if (!connected) {
      throw new Error("Call connect() before using Chat SDK state");
    }

    return database;
  };

  const queueDepth = async (threadId: string) => {
    const [row] = await db().query<{ depth: string | number }>(depthQuery, [
      namespace,
      "queue",
      threadId,
      Date.now(),
    ]);

    return Number(row?.depth ?? 0);
  };

  return {
    connect() {
      connected = true;

      return Promise.resolve();
    },
    disconnect() {
      connected = false;

      return Promise.resolve();
    },
    async subscribe(threadId) {
      await db().query(
        "INSERT INTO nt_chat_subscriptions (namespace, thread_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
        [namespace, threadId]
      );
    },
    async unsubscribe(threadId) {
      await db().query(
        "DELETE FROM nt_chat_subscriptions WHERE namespace = ? AND thread_id = ?",
        [namespace, threadId]
      );
    },
    async isSubscribed(threadId) {
      const rows = await db().query(
        "SELECT 1 FROM nt_chat_subscriptions WHERE namespace = ? AND thread_id = ?",
        [namespace, threadId]
      );

      return rows.length > 0;
    },
    async acquireLock(threadId, ttlMs) {
      const now = Date.now();
      const token = crypto.randomUUID();
      const expiresAt = positive(now + positive(ttlMs, "Lock TTL"), "Expiry");

      const rows = await db().query(
        `INSERT INTO nt_chat_locks (namespace, thread_id, token, expires_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (namespace, thread_id) DO UPDATE SET token = excluded.token, expires_at = excluded.expires_at
         WHERE nt_chat_locks.expires_at <= ? RETURNING token`,
        [namespace, threadId, token, expiresAt, now]
      );

      return rows.length ? { threadId, token, expiresAt } : null;
    },
    async extendLock(lock: Lock, ttlMs) {
      const now = Date.now();

      const rows = await db().query(
        `UPDATE nt_chat_locks SET expires_at = ? WHERE namespace = ? AND thread_id = ?
         AND token = ? AND expires_at > ? RETURNING token`,
        [expiration(now, ttlMs), namespace, lock.threadId, lock.token, now]
      );

      return rows.length > 0;
    },
    async releaseLock(lock: Lock) {
      await db().query(
        "DELETE FROM nt_chat_locks WHERE namespace = ? AND thread_id = ? AND token = ?",
        [namespace, lock.threadId, lock.token]
      );
    },
    async forceReleaseLock(threadId) {
      await db().query(
        "DELETE FROM nt_chat_locks WHERE namespace = ? AND thread_id = ?",
        [namespace, threadId]
      );
    },
    async get<T>(key: string) {
      const [row] = await db().query<Payload>(
        `SELECT payload FROM nt_chat_cache WHERE namespace = ? AND cache_key = ? AND ${live}`,
        [namespace, key, Date.now()]
      );

      const result: T | null = row ? JSON.parse(row.payload) : null;

      return result;
    },
    async set(key, value, ttlMs) {
      await db().query(cacheWrite, [
        namespace,
        key,
        encode(value),
        expiration(Date.now(), ttlMs),
      ]);
    },
    async setIfNotExists(key, value, ttlMs) {
      const now = Date.now();

      const rows = await db().query(
        `${cacheWrite} WHERE nt_chat_cache.expires_at <= ? RETURNING cache_key`,
        [namespace, key, encode(value), expiration(now, ttlMs), now]
      );

      return rows.length > 0;
    },
    async delete(key) {
      await db().query(
        "DELETE FROM nt_chat_cache WHERE namespace = ? AND cache_key = ?",
        [namespace, key]
      );
    },
    async appendToList(key, value, options) {
      const stream: Stream = [namespace, "list", key];
      const now = Date.now();
      const expiresAt = expiration(now, options?.ttlMs);
      await db().batch([
        ...reserve(stream, now),
        {
          sql: `UPDATE nt_chat_items SET expires_at = ? WHERE ${streamFilter}`,
          params: [expiresAt, ...stream],
        },
        ...append(stream, encode(value), expiresAt, options?.maxLength),
      ]);
    },
    async getList<T>(key: string) {
      const rows = await db().query<Payload>(
        `SELECT payload FROM nt_chat_items WHERE ${streamFilter} AND ${live} ORDER BY item_position`,
        [namespace, "list", key, Date.now()]
      );

      return rows.map<T>((row) => JSON.parse(row.payload));
    },
    queueDepth,
    async enqueue(threadId, entry: QueueEntry, maxSize) {
      const stream: Stream = [namespace, "queue", threadId];
      const now = Date.now();

      if (entry.expiresAt <= now) {
        return queueDepth(threadId);
      }

      const payload = encode({
        enqueuedAt: entry.enqueuedAt,
        expiresAt: entry.expiresAt,
        message: entry.message.toJSON(),
        userKey: entry.message.userKey,
      } satisfies StoredEntry);

      const results = await db().batch([
        ...reserve(stream, now),
        ...append(stream, payload, entry.expiresAt, maxSize),
        { sql: depthQuery, params: [...stream, now] },
      ]);

      return Number(results.at(-1)?.[0]?.depth ?? 0);
    },
    async dequeue(threadId) {
      const stream: Stream = [namespace, "queue", threadId];

      const results = await db().batch([
        ...reserve(stream, Date.now()),
        {
          sql: `DELETE FROM nt_chat_items WHERE ${streamFilter} AND item_position =
            (SELECT MIN(item_position) FROM nt_chat_items WHERE ${streamFilter}) RETURNING payload`,
          params: [...stream, ...stream],
        },
      ]);

      const payload = results.at(-1)?.[0]?.payload;

      return payload === undefined ? null : decodeEntry(String(payload));
    },
    async cleanup(limit = 1000) {
      const { expired, streams } = cleanupStatements(
        namespace,
        positive(limit, "Cleanup limit")
      );

      const results = await db().batch(expired);

      // Release item locks before pruning stream heads to avoid lock inversion.
      const heads = await db().query(streams.sql, streams.params);

      return results.reduce((total, rows) => total + rows.length, heads.length);
    },
  } satisfies ChatState;
};
