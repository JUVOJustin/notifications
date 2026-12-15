import { describe, expect, it } from "vitest";

import { createChatState } from "../src/chat-state.js";
import { migrate } from "../src/migrations.js";
import type { Database } from "../src/storage.js";
import { garden, minute, note, target, user } from "./garden.js";
import { scheduledDigestTests } from "./scheduled-digests.js";
import { subscriptionTests } from "./subscriptions.js";

const required = <T>(value: T | undefined) => {
  if (!value) {
    throw new Error("Missing test fixture");
  }

  return value;
};

export const behavior = (name: string, connect: () => Database) => {
  describe(name, () => {
    subscriptionTests(connect);
    scheduledDigestTests(connect);
    it("collects multiple types and waits for every item's full grace period", async () => {
      const { api, clock, record } = await garden(connect());
      await api.notify(note("one"));
      clock.time = 2 * minute;
      const second = await api.notify(note("two"));
      clock.time = 4 * minute;
      await api.notify(note("three", "harvest"));
      await api.inbox("fern").markRead(second.items.map((item) => item.id));
      clock.time = 9 * minute - 1;
      await expect(api.dispatchDue()).resolves.toStrictEqual([]);
      clock.time += 1;
      await expect(api.dispatchDue()).resolves.toMatchObject([
        { status: "accepted" },
      ]);
      expect(record.posts).toStrictEqual([
        {
          kind: "message",
          threadId: "record:fern",
          message: "en/sprout/one + en/harvest/three",
        },
      ]);
      const statuses = await api.deliveries(target);
      expect(statuses.map((row) => row.status)).toStrictEqual([
        "accepted",
        "cancelled",
        "accepted",
      ]);
      expect(statuses[1]?.messageId).toBeNull();
    });
    it("scopes list, read, group and cursor operations by tenant and user", async () => {
      const { service, api } = await garden(connect());
      const other = service.forTenant(crypto.randomUUID());
      const inbox = api.inbox("fern");

      const a = await api.notify({
        ...note("seed"),
        users: [user(), user("bay")],
      });

      await api.notify(note("leaf"));
      await other.notify(note("seed"));
      await api.inbox("bay").markRead(a.items.map((i) => i.id));
      await other.inbox("fern").markRead(a.items.map((i) => i.id));
      await expect(inbox.unreadCount()).resolves.toBe(2);
      await expect(other.inbox("fern").unreadCount()).resolves.toBe(1);
      await expect(api.inbox("bay").unreadCount()).resolves.toBe(0);
      const first = await inbox.list({ limit: 1 });

      const second = await inbox.list({
        before: required(first.next ?? undefined),
        limit: 1,
      });

      expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
      await expect(inbox.groups()).resolves.toStrictEqual([
        { key: "orchard", total: 2, unread: 2, latest: 0 },
      ]);
    });
    it("deduplicates concurrent events across callers and rejects mismatched replays", async () => {
      const { api } = await garden(connect());

      const receipts = await Promise.all([
        api.notify(note("one")),
        api.notify(note("one")),
      ]);

      expect(receipts.filter((x) => x.duplicate)).toHaveLength(1);
      expect(receipts[0]?.items).toStrictEqual(receipts[1]?.items);
      await expect(api.notify(note("one", "harvest"))).rejects.toThrow(
        "Event ID"
      );
      await expect(api.inbox("fern").unreadCount()).resolves.toBe(1);
    });
    it("hands a due batch to one dispatcher even if two workers race", async () => {
      const { api, clock, record } = await garden(connect());
      await api.notify(note("one"));
      clock.time = 5 * minute;

      const reports = await Promise.all([
        api.dispatchDue(),
        api.dispatchDue(),
        api.dispatchDue(),
      ]);

      expect(reports.flat()).toHaveLength(1);
      expect(record.attempts).toHaveLength(1);
    });
    it("keeps shared posts independent, records the actor and never treats feedback as a read", async () => {
      const seen: string[] = [];

      const { api, clock, record } = await garden(connect(), {
        onFeedback: (event) => {
          seen.push(event.actorId);
        },
      });

      const shared = { kind: "shared", id: "fern" } as const;
      await api.notify({ ...note("new"), shared: [user("fern", "de")] });
      clock.time = 5 * minute;
      await api.dispatchDue();
      expect(record.posts).toHaveLength(2);
      const [post] = await api.deliveries(shared);

      const event = {
        id: "f1",
        actorId: "willow",
        deliveryId: required(post).id,
        kind: "clicked",
        details: { action: "water" },
      };

      await api.recordFeedback(shared, event);
      await api.recordFeedback(shared, event);
      expect(seen).toStrictEqual(["willow"]);
      await expect(
        api.feedback(target, event.deliveryId)
      ).resolves.toStrictEqual([]);
      await expect(
        api.feedback(shared, event.deliveryId)
      ).resolves.toMatchObject([event]);
      await expect(api.inbox("fern").unreadCount()).resolves.toBe(1);
    });
    it("cancels waiting personal sends permanently on opt-out and leaves shared targets alone", async () => {
      const { api, clock, record } = await garden(connect());
      await api.notify({ ...note("old"), shared: [user("fern", "de")] });
      await api.setPreference("fern", {
        type: "sprout",
        channel: "mail",
        enabled: false,
      });
      await api.notify(note("hidden"));
      await api.setPreference("fern", {
        type: "sprout",
        channel: "mail",
        enabled: true,
      });
      await api.notify(note("new"));
      clock.time = 5 * minute;
      await api.dispatchDue();
      expect(record.posts).toHaveLength(2);
      expect(record.posts).toContainEqual({
        threadId: "record:fern",
        kind: "message",
        message: "de/sprout/old",
      });
      expect(record.posts).toContainEqual({
        threadId: "record:fern",
        kind: "message",
        message: "en/sprout/new",
      });
      await expect(
        api.deliveries(target, { status: "cancelled" })
      ).resolves.toMatchObject([{ eventId: "old", cancelled: "opted-out" }]);
    });
    it("keeps an ambiguous result for explicit reconciliation without a second send", async () => {
      const { api, clock, record } = await garden(
        connect(),
        {},
        {
          onPost: () => {
            throw new Error("Connection interrupted");
          },
        }
      );

      await api.notify(note("wind"));
      clock.time = 5 * minute;
      const [report] = await api.dispatchDue();
      expect(report?.status).toBe("unknown");
      clock.time = 90 * minute;
      await api.dispatchDue();
      expect(record.attempts).toHaveLength(1);
      await api.confirmOutcome(required(report).batchId, {
        status: "accepted",
        messageId: "confirmed",
      });
      await expect(api.deliveries(target)).resolves.toMatchObject([
        { messageId: "confirmed", status: "accepted" },
      ]);
    });
    it("uses SQL-backed Chat SDK locks, lists and cache keys within the requested namespace", async () => {
      const db = connect();
      await migrate(db);
      const state = createChatState(db, crypto.randomUUID());
      await state.connect();

      const claims = await Promise.all([
        state.acquireLock("rose", 60_000),
        state.acquireLock("rose", 60_000),
      ]);

      expect(claims.filter(Boolean)).toHaveLength(1);
      await state.set("label", { status: "growing" });
      await expect(state.get("label")).resolves.toStrictEqual({
        status: "growing",
      });
      await state.appendToList("stream", "a");
      await state.appendToList("stream", "b", { maxLength: 1 });
      await expect(state.getList("stream")).resolves.toStrictEqual(["b"]);
      await state.disconnect();
    });
  });
};
