import { DatabaseSync } from "node:sqlite";

import { Message } from "chat";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createChatState } from "../src/chat-state.js";
import type { ChatState } from "../src/chat-state.js";
import { migrate } from "../src/migrations.js";
import { sqlite } from "../src/sqlite.js";

const start = Date.UTC(2026, 1, 4);
const stream = "garden:seedlings";

const entry = (id: string, ttl = 1000) => {
  const message = new Message({
    id,
    threadId: stream,
    text: "Seed tray ready",
    raw: { tray: "fern" },
    formatted: { type: "root", children: [] },
    attachments: [],
    author: {
      userId: "gardener",
      userName: "fern",
      fullName: "Garden helper",
      isBot: false,
      isMe: false,
    },
    metadata: { dateSent: new Date(), edited: false },
  });

  message.userKey = "greenhouse";

  return { message, enqueuedAt: Date.now(), expiresAt: Date.now() + ttl };
};

describe("Chat SDK state", () => {
  let connection: DatabaseSync;
  let state: ChatState;
  let peer: ChatState;
  let other: ChatState;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(start);
    connection = new DatabaseSync(":memory:");
    const db = sqlite(connection);
    await migrate(db);
    state = createChatState(db);
    peer = createChatState(db);
    other = createChatState(db, "orchard");
    await Promise.all([state.connect(), peer.connect(), other.connect()]);
  });

  afterEach(() => {
    vi.useRealTimers();
    connection.close();
  });

  it("persists thread subscriptions across disconnects without closing the host database", async () => {
    await Promise.all([state.subscribe(stream), peer.subscribe(stream)]);
    await state.disconnect();
    await expect(state.isSubscribed(stream)).rejects.toThrow("connect");
    await expect(peer.isSubscribed(stream)).resolves.toBeTruthy();
    await expect(other.isSubscribed(stream)).resolves.toBeFalsy();
    await state.connect();
    await state.unsubscribe(stream);
    await expect(peer.isSubscribed(stream)).resolves.toBeFalsy();
  });

  it("admits a single lock holder and rejects a replaced token", async () => {
    const [first, second] = await Promise.all([
      state.acquireLock(stream, 50),
      peer.acquireLock(stream, 50),
    ]);

    const winner = first ?? second;

    expect([first, second].filter(Boolean)).toHaveLength(1);
    expect.assert(winner);
    await peer.forceReleaseLock(stream);
    const replacement = await peer.acquireLock(stream, 50);
    expect.assert(replacement);
    await expect(state.extendLock(winner, 100)).resolves.toBeFalsy();
    await state.releaseLock(winner);
    await expect(state.acquireLock(stream, 50)).resolves.toBeNull();
    await peer.releaseLock(replacement);
    await expect(state.acquireLock(stream, 50)).resolves.toBeTruthy();
  });

  it("extends only a live token and cannot resurrect an expired lease", async () => {
    const first = await state.acquireLock(stream, 10);
    expect.assert(first);
    vi.setSystemTime(start + 5);
    await expect(state.extendLock(first, 15)).resolves.toBeTruthy();
    vi.setSystemTime(start + 10);
    await expect(peer.acquireLock(stream, 10)).resolves.toBeNull();
    vi.setSystemTime(start + 20);
    await expect(state.extendLock(first, 30)).resolves.toBeFalsy();
    await expect(peer.acquireLock(stream, 10)).resolves.toBeTruthy();
  });

  it("keeps live cache entries atomic across clients and expires at the exact boundary", async () => {
    const inserted = await Promise.all([
      state.setIfNotExists(stream, 1, 5),
      peer.setIfNotExists(stream, 2, 5),
    ]);

    expect(inserted.filter(Boolean)).toHaveLength(1);
    await expect(other.get(stream)).resolves.toBeNull();
    vi.setSystemTime(start + 5);
    await expect(state.get(stream)).resolves.toBeNull();
    await expect(
      peer.setIfNotExists(stream, { mint: true })
    ).resolves.toBeTruthy();
    await expect(state.get(stream)).resolves.toStrictEqual({ mint: true });
  });

  it("round-trips JSON, replaces expiring data, and deletes cache entries", async () => {
    await state.set(stream, "first", 10);
    await peer.set(stream, ["mint", null]);
    vi.setSystemTime(start + 15);
    await expect(state.get(stream)).resolves.toStrictEqual(["mint", null]);
    await expect(peer.setIfNotExists(stream, "replace")).resolves.toBeFalsy();
    await peer.delete(stream);
    await expect(state.get(stream)).resolves.toBeNull();
    await expect(state.set(stream, undefined)).rejects.toThrow("JSON");
  });

  it("refreshes the retained list, trims oldest values and never revives expired items", async () => {
    await state.appendToList(stream, "seed", { ttlMs: 10 });
    await peer.appendToList(stream, "water", { ttlMs: 10 });
    vi.setSystemTime(start + 5);
    await peer.appendToList(stream, "light", { ttlMs: 10, maxLength: 2 });
    vi.setSystemTime(start + 10);
    await expect(state.getList(stream)).resolves.toStrictEqual([
      "water",
      "light",
    ]);
    await expect(other.getList(stream)).resolves.toStrictEqual([]);
    vi.setSystemTime(start + 15);
    await state.appendToList(stream, "soil");
    await expect(peer.getList(stream)).resolves.toStrictEqual(["soil"]);
  });

  it("trims a bounded queue and restores Chat SDK Message instances with dates and identity", async () => {
    await state.enqueue(stream, entry("a"), 2);
    await peer.enqueue(stream, entry("b"), 2);
    await expect(state.enqueue(stream, entry("c"), 2)).resolves.toBe(2);
    const next = await peer.dequeue(stream);
    expect(next?.message).toBeInstanceOf(Message);
    expect(next?.message).toMatchObject({
      id: "b",
      metadata: { dateSent: new Date(start) },
      userKey: "greenhouse",
    });
    await expect(state.dequeue(stream)).resolves.toMatchObject({
      message: { id: "c" },
    });
    await expect(peer.dequeue(stream)).resolves.toBeNull();
  });

  it("drops stale queue entries before they can evict a live entry", async () => {
    await peer.enqueue(stream, entry("a", 5), 2);
    await state.enqueue(stream, entry("b"), 2);
    vi.setSystemTime(start + 5);
    await expect(state.queueDepth(stream)).resolves.toBe(1);
    await expect(state.enqueue(stream, entry("c", 0), 1)).resolves.toBe(1);
    await expect(other.queueDepth(stream)).resolves.toBe(0);

    const popped = await Promise.all([
      peer.dequeue(stream),
      state.dequeue(stream),
    ]);

    expect(popped.filter(Boolean)).toStrictEqual([
      expect.objectContaining({
        message: expect.objectContaining({ id: "b" }),
      }),
    ]);
  });

  it("prunes expired state and empty heads in bounded batches by namespace", async () => {
    await state.set("a", "mint", 5);
    await state.set("b", "fern", 5);
    await peer.acquireLock(stream, 5);
    await state.enqueue(stream, entry("a", 5), 2);
    await state.appendToList(stream, "one");
    await other.set(stream, true, 5);
    vi.setSystemTime(start + 5);
    await expect(state.cleanup(1)).resolves.toBe(4);
    await expect(peer.cleanup(1)).resolves.toBe(1);
    await expect(state.cleanup()).resolves.toBe(0);
    await expect(other.cleanup()).resolves.toBe(1);
    await expect(peer.getList(stream)).resolves.toStrictEqual(["one"]);
  });
});
