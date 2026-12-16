import { DatabaseSync } from "node:sqlite";

import { createMemoryState } from "@chat-adapter/state-memory";
import { Chat } from "chat";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { defineNotification, withNotifications } from "../src/index.js";
import type { NotificationDefinition } from "../src/index.js";
import { migrate } from "../src/migrations.js";
import { sqlite } from "../src/sqlite.js";
import { recordingAdapter } from "../src/testing.js";
import {
  garden,
  gardenType,
  group,
  minute,
  note,
  parse,
  target,
  user,
} from "./garden.js";

const instant = defineNotification({
  id: "sprout",
  parse,
  inbox: { required: true, render: ({ data }) => ({ title: data.plant }) },
  channels: { mail: { render: ({ data }) => data.plant } },
});

const label = () => "sprout";

const unusable: {
  type: NotificationDefinition<ReturnType<typeof parse>>;
  message: string;
}[] = [
  {
    type: { id: "mute", parse },
    message: "needs an inbox or an external channel",
  },
  {
    type: { id: "echo", parse, channels: { inbox: { render: label } } },
    message: "Reserved channel name",
  },
  {
    type: {
      id: "stray",
      parse,
      channels: {
        chat: { render: label, group: { id: "garden", key: label } },
      },
    },
    message: "group belongs to another channel",
  },
];

describe("Dispatch rules", () => {
  let connection: DatabaseSync;
  const database = () => sqlite(connection);

  beforeEach(() => {
    connection = new DatabaseSync(":memory:");
  });
  afterEach(() => {
    connection.close();
  });

  it("uses a live Chat instance without taking over its lifecycle or reading chat history", async () => {
    const db = database();
    await migrate(db);
    const state = createMemoryState();
    const record = recordingAdapter();

    const chat = new Chat({
      state,
      userName: "Example garden",
      adapters: { record },
      logger: "silent",
    });

    await chat.initialize();
    const initialize = vi.spyOn(chat, "initialize");
    const history = vi.spyOn(state, "get");
    const api = withNotifications(chat, { db, types: [instant] });
    await api.notify(note("fresh"));
    await api.dispatchDue();
    expect(api.chat).toBe(chat);
    expect(initialize).not.toHaveBeenCalled();
    expect(history).not.toHaveBeenCalled();
    expect(record.posts).toHaveLength(1);
    await chat.shutdown();
  });

  it("keeps an obligatory inbox while users disable all outbound channels", async () => {
    const { api, record } = await garden(database(), { types: [instant] });
    await api.setPreference("fern", { type: "sprout", enabled: false });
    await api.notify(note("frost"));
    await api.dispatchDue();
    await expect(api.inbox("fern").unreadCount()).resolves.toBe(1);
    await expect(
      api.setPreference("fern", {
        type: "sprout",
        channel: "inbox",
        enabled: false,
      })
    ).rejects.toThrow("inbox");
    expect(record.posts).toHaveLength(0);
  });

  it("keeps consecutive windows apart, applies a minimum interval and isolates entity keys", async () => {
    const { api, clock, record } = await garden(database(), {
      groups: [{ ...group, minIntervalMs: 9 * minute }],
    });

    await api.notify(note("first"));
    clock.time = 5 * minute;
    await api.notify(note("next"));
    await api.notify(note("independent", "sprout", "patio"));
    await api.dispatchDue();
    expect(record.posts).toHaveLength(1);
    clock.time = 10 * minute;
    await api.dispatchDue();
    expect(record.posts.at(-1)).toMatchObject({
      message: "en/sprout/independent",
    });
    expect(record.posts).toHaveLength(2);
    clock.time = 14 * minute;
    await api.dispatchDue();
    expect(record.posts.at(-1)).toMatchObject({ message: "en/sprout/next" });
  });

  it("backs off only explicitly safe failures and caps attempts", async () => {
    const { api, clock, record } = await garden(
      database(),
      {
        types: [instant],
        classifyError: () => "transient",
        retryDelayMs: 100,
        maxAttempts: 3,
      },
      {
        onPost: () => {
          throw new Error("Rejected before acceptance");
        },
      }
    );

    await api.notify(note("fresh"));
    await expect(api.dispatchDue()).resolves.toMatchObject([
      { status: "pending", attempts: 1 },
    ]);
    clock.time = 100;
    await expect(api.dispatchDue()).resolves.toMatchObject([
      { status: "pending", attempts: 2 },
    ]);
    clock.time = 299;
    await expect(api.dispatchDue()).resolves.toStrictEqual([]);
    clock.time = 300;
    await expect(api.dispatchDue()).resolves.toMatchObject([
      { status: "failed", attempts: 3 },
    ]);
    expect(record.attempts).toHaveLength(3);
  });

  it("makes a concurrent opt-out permanent even when an in-flight post is safely rejected", async () => {
    const gate = Promise.withResolvers<undefined>();
    const started = Promise.withResolvers<undefined>();

    const { api, record, clock } = await garden(
      database(),
      { types: [instant], classifyError: () => "transient" },
      {
        onPost: async () => {
          started.resolve(undefined);
          await gate.promise;
          throw new Error("Rejected before acceptance");
        },
      }
    );

    await api.notify(note("old"));
    const pending = api.dispatchDue();
    await started.promise;
    await api.setPreference("fern", { type: "sprout", enabled: false });
    await api.setPreference("fern", { type: "sprout", enabled: true });
    gate.resolve(undefined);
    await expect(pending).resolves.toMatchObject([{ status: "cancelled" }]);
    clock.time = minute;
    await api.dispatchDue();
    expect(record.attempts).toHaveLength(1);
    await expect(api.deliveries(target)).resolves.toMatchObject([
      { status: "cancelled", cancelled: "opted-out" },
    ]);
  });

  it("leaves a lost dispatcher claim unknown even after a late success", async () => {
    const gate = Promise.withResolvers<undefined>();
    const started = Promise.withResolvers<undefined>();

    const { api, record, clock } = await garden(
      database(),
      { types: [instant], sendingTimeoutMs: 500 },
      {
        onPost: () => {
          started.resolve(undefined);

          return gate.promise;
        },
      }
    );

    await api.notify(note("fog"));
    const active = api.dispatchDue();
    await started.promise;
    clock.time = 501;
    await expect(api.dispatchDue()).resolves.toStrictEqual([]);
    gate.resolve(undefined);
    await expect(active).resolves.toMatchObject([{ status: "unknown" }]);
    expect(record.attempts).toHaveLength(1);
  });

  it("supports vetoes and resolution independently of read signals", async () => {
    const type = defineNotification({
      id: "sprout",
      parse,
      channels: {
        mail: {
          unlessRead: false,
          render: ({ data }) => (data.plant === "gone" ? null : data.plant),
        },
      },
    });

    const { api, record } = await garden(database(), { types: [type] });
    const first = await api.notify(note("active"));
    await api.notify(note("gone"));
    const resolved = await api.notify(note("fixed"));
    await api.inbox("fern").markRead(first.items.map((item) => item.id));
    await api.inbox("fern").resolve(resolved.items.map((item) => item.id));
    await api.dispatchDue();
    expect(record.posts).toStrictEqual([
      { kind: "message", threadId: "record:fern", message: "active" },
    ]);
    await expect(api.inbox("fern").unreadCount()).resolves.toBe(0);
  });

  it("rechecks the snapshot if an item is read while an asynchronous template is rendering", async () => {
    const started = Promise.withResolvers<undefined>();
    const gate = Promise.withResolvers<undefined>();

    const type = defineNotification({
      id: "sprout",
      parse,
      channels: {
        mail: {
          render: async () => {
            started.resolve(undefined);
            await gate.promise;

            return "Buds";
          },
        },
      },
    });

    const { api, record } = await garden(database(), { types: [type] });
    const receipt = await api.notify(note("active"));
    const pending = api.dispatchDue();
    await started.promise;
    await api.inbox("fern").markRead(receipt.items.map((item) => item.id));
    gate.resolve(undefined);
    await expect(pending).resolves.toStrictEqual([]);
    expect(record.posts).toHaveLength(0);
  });

  it("delivers a native Chat SDK postable once per route, preserving its acceptance when onPosted fails", async () => {
    let callbacks = 0;

    const posted = () => {
      callbacks += 1;
      throw new Error("Local callback failed");
    };

    const type = defineNotification({
      id: "sprout",
      parse,
      channels: {
        mail: {
          render: ({ data }) => ({
            $$typeof: Symbol.for("chat.postable"),
            kind: "demo.plant",
            getFallbackText: () => data.plant,
            isSupported: () => true,
            getPostData: () => ({ title: data.plant }),
            onPosted: posted,
          }),
        },
      },
    });

    const { api, record } = await garden(database(), {
      types: [type],
      classifyError: () => "transient",
    });

    const route = { adapter: "record", threadId: "record:tablet" };
    await api.notify({
      ...note("seed"),
      users: [
        {
          ...user(),
          routes: {
            mail: [route, route, { ...route, threadId: "record:phone" }],
          },
        },
      ],
    });
    await api.dispatchDue();
    expect(record.posts).toHaveLength(2);
    expect(record.posts[0]).toMatchObject({
      kind: "object",
      objectKind: "demo.plant",
      data: { title: "seed" },
    });
    expect(callbacks).toBe(2);
    await expect(
      api.deliveries(target, { status: "accepted" })
    ).resolves.toHaveLength(2);
  });

  it("rejects values whose serialized representation changes the declared data type", async () => {
    const type = defineNotification({
      id: "sprout",
      parse: () => ({ created: new Date(0) }),
      inbox: { render: ({ data }) => ({ title: data.created.toISOString() }) },
    });

    const { api } = await garden(database(), { types: [type] });
    await expect(api.notify(note("clock"))).rejects.toThrow("plain JSON");
    await expect(api.inbox("fern").unreadCount()).resolves.toBe(0);
  });

  it("rejects malformed or unknown input before committing partial results", async () => {
    const { api } = await garden(database());
    await expect(api.notify(note("oops", "typo"))).rejects.toThrow(
      "Unknown notification type"
    );
    await expect(api.notify({ ...note("oops"), data: {} })).rejects.toThrow(
      "Expected a plant"
    );
    await expect(
      api.notify({
        ...note("oops"),
        users: [
          user(),
          {
            id: "fake",
            routes: { mail: [{ adapter: "missing", threadId: "id" }] },
          },
        ],
      })
    ).rejects.toThrow("Unknown Chat");
    await expect(api.inbox("fern").unreadCount()).resolves.toBe(0);
    await expect(
      garden(database(), { types: [gardenType("sprout"), instant] })
    ).rejects.toThrow("Duplicate");
  });

  it.each(unusable)(
    "rejects the channel layout of $type.id before anything is sent",
    async ({ type, message }) => {
      await expect(
        garden(database(), { types: [defineNotification(type)] })
      ).rejects.toThrow(message);
    }
  );
});
