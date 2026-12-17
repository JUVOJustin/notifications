import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineNotification, withNotifications } from "../src/index.js";
import type { DigestDefinition } from "../src/index.js";
import { sqlite } from "../src/sqlite.js";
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

const summary = {
  channel: "mail",
  intervalMinutes: 15,
  render: ({ entries, endsAt }) =>
    `${endsAt / minute}m · ${entries.map(({ post }) => post).join(", ")}`,
} satisfies DigestDefinition;

const schedule = { ...summary, choices: [0, 15, 60] };

const catalog = {
  channels: [
    { id: "inbox", label: "Inbox" },
    { id: "mail", label: "Email" },
  ],
  subscriptions: [
    { id: "plants", types: ["sprout", "harvest"], label: "Plants" },
  ],
};

describe("Scheduled delivery lifecycle", () => {
  let connection: DatabaseSync;
  const database = () => sqlite(connection);

  beforeEach(() => {
    connection = new DatabaseSync(":memory:");
  });
  afterEach(() => {
    connection.close();
  });

  it("reports a push digest only after reservation succeeds", async () => {
    const warnings: string[] = [];

    const { api, clock, record } = await garden(database(), {
      digests: [summary],
      onPushDigestWarning: (message) => {
        warnings.push(message);
      },
    });

    Object.assign(record, { deliveryKind: "push" });
    await api.notify(note("mint"));
    clock.time = 15 * minute;
    connection.exec(`CREATE TRIGGER reject_claim BEFORE UPDATE ON nt_batches
      WHEN NEW.status = 'sending' BEGIN SELECT RAISE(ABORT, 'reservation failed'); END`);
    await expect(api.dispatchDue()).rejects.toThrow("reservation failed");
    expect(warnings).toHaveLength(0);
    expect(record.posts).toHaveLength(0);
    connection.exec("DROP TRIGGER reject_claim");
    await api.dispatchDue();
    expect(warnings).toHaveLength(1);
    expect(record.posts).toHaveLength(1);
  });

  it("keeps concurrent events in one slot and sends it once across competing dispatchers", async () => {
    const { api, clock, record } = await garden(database(), {
      digests: [summary],
    });

    clock.time = 8 * minute;
    await Promise.all([
      api.notify(note("mint")),
      api.notify(note("sage")),
      api.notify(note("mint")),
    ]);
    const jobs = await api.deliveries(target);

    expect(new Set(jobs.map((job) => job.batchId)).size).toBe(1);

    clock.time = 15 * minute;
    const runs = await Promise.all([api.dispatchDue(), api.dispatchDue()]);

    expect(runs.flat()).toMatchObject([{ status: "accepted" }]);

    expect(record.posts).toMatchObject([
      { message: "15m · en/sprout/mint, en/sprout/sage" },
    ]);
    const results = await api.deliveries(target);

    expect(results[0]?.messageId).toBeTruthy();

    expect(results[1]?.messageId).toBe(results[0]?.messageId);
  });

  it("keeps a safe retry on the original slot, removes newly read entries and isolates the next slot", async () => {
    let rejected = false;

    const { api, record, clock } = await garden(
      database(),
      {
        digests: [summary],
        classifyError: () => "transient",
        retryDelayMs: minute,
      },
      {
        onPost: () => {
          if (!rejected) {
            rejected = true;
            throw new Error("Rejected before acceptance");
          }
        },
      }
    );

    const first = await api.notify(note("a"));

    await api.notify(note("b"));

    clock.time = 15 * minute;

    await expect(api.dispatchDue()).resolves.toMatchObject([
      { status: "pending", attempts: 1 },
    ]);

    await api.notify(note("c"));

    await api.inbox("fern").markRead(first.items.map((item) => item.id));

    await expect(
      api.deliveries(target, { eventId: "b" })
    ).resolves.toMatchObject([
      {
        dueAt: 16 * minute,
        digest: { startsAt: 0, endsAt: 15 * minute, intervalMinutes: 15 },
      },
    ]);

    clock.time = 16 * minute;

    await api.dispatchDue();

    clock.time = 30 * minute;

    await api.dispatchDue();

    expect(record.attempts).toMatchObject([
      { message: "15m · en/sprout/a, en/sprout/b" },
      { message: "15m · en/sprout/b" },
      { message: "30m · en/sprout/c" },
    ]);
  });

  it("preserves an ambiguous result across restarts without a second post", async () => {
    const db = database();

    const { api, record, clock, service, tenant } = await garden(
      db,
      { digests: [summary] },
      {
        onPost: () => {
          throw new Error("Unknown result");
        },
      }
    );

    await api.notify(note("mint"));

    await api.notify(note("thyme"));

    clock.time = 15 * minute;

    await expect(api.dispatchDue()).resolves.toMatchObject([
      { status: "unknown" },
    ]);
    await service.close();
    const restarted = await garden(db, { digests: [summary] });
    restarted.clock.time = 60 * minute;
    const previous = restarted.service.forTenant(tenant);

    await expect(previous.dispatchDue()).resolves.toStrictEqual([]);

    expect(record.attempts).toHaveLength(1);

    expect(restarted.record.attempts).toHaveLength(0);
    const [delivery] = await previous.deliveries(target);
    expect.assert(delivery);
    await previous.confirmOutcome(delivery.batchId, {
      status: "accepted",
      messageId: "confirmed",
    });

    await expect(previous.deliveries(target)).resolves.toMatchObject([
      { status: "accepted", messageId: "confirmed" },
      { status: "accepted", messageId: "confirmed" },
    ]);
    await restarted.service.close();
  });

  it("retains the original slot through policy changes and rejects a missing digest renderer", async () => {
    const db = database();

    const { api, record, clock, service, tenant } = await garden(db, {
      digests: [summary],
    });

    await api.notify(note("one"));

    const options = {
      db,
      now: () => clock.time,
      types: [gardenType("sprout")],
      groups: [group],
    };

    const hourly = withNotifications(service.chat, {
      ...options,
      digests: [{ ...summary, intervalMinutes: 60 }],
    }).forTenant(tenant);

    await hourly.notify(note("two"));
    await hourly.notify(note("three"));

    clock.time = 15 * minute;
    await hourly.dispatchDue();

    expect(record.posts).toMatchObject([{ message: "15m · en/sprout/one" }]);

    const unconfigured = withNotifications(service.chat, options).forTenant(
      tenant
    );

    clock.time = 60 * minute;

    await expect(unconfigured.dispatchDue()).resolves.toMatchObject([
      { status: "failed", attempts: 0 },
    ]);

    expect(record.attempts).toHaveLength(1);
  });

  it("keeps tenant, language and route boundaries even when the same person uses both profiles", async () => {
    const { api, service, record, clock } = await garden(database(), {
      digests: [schedule],
    });

    const other = service.forTenant("another");

    await api
      .subscriptions()
      .update("fern", { channel: "mail", intervalMinutes: 60 });

    await api.notify(note("single"));
    await other.notify(note("english"));
    await other.notify({ ...note("deutsch"), users: [user("fern", "de")] });
    await other.notify({
      ...note("tablet"),
      users: [
        {
          id: "fern",
          routes: { mail: [{ adapter: "record", threadId: "record:tablet" }] },
        },
      ],
    });

    clock.time = 15 * minute;

    await api.dispatchDue();

    expect(record.attempts).toHaveLength(0);
    await other.dispatchDue();

    expect(record.posts).toHaveLength(3);

    expect(record.posts).toStrictEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: "15m · en/sprout/english",
          threadId: "record:fern",
        }),
        expect.objectContaining({
          message: "15m · de/sprout/deutsch",
          threadId: "record:fern",
        }),
        expect.objectContaining({
          message: "15m · en/sprout/tablet",
          threadId: "record:tablet",
        }),
      ])
    );
  });

  it("allows explicit read-through summaries, per-entry vetoes and a final digest veto", async () => {
    const type = defineNotification({
      id: "sprout",
      parse,
      channels: {
        mail: {
          unlessRead: false,
          render: ({ data }) => (data.plant === "private" ? null : data.plant),
        },
      },
    });

    const { api, record, clock } = await garden(database(), {
      types: [type],
      digests: [
        {
          ...summary,
          render: (digest) =>
            digest.startsAt === 0 ? summary.render(digest) : null,
        },
      ],
    });

    const first = await api.notify(note("included"));

    await api.inbox("fern").markRead(first.items.map((item) => item.id));

    await api.notify(note("private"));

    clock.time = 15 * minute;

    await api.dispatchDue();

    await api.notify(note("suppressed"));

    clock.time = 30 * minute;

    await expect(api.dispatchDue()).resolves.toMatchObject([
      { status: "cancelled" },
    ]);

    expect(record.attempts).toMatchObject([{ message: "15m · included" }]);

    await expect(
      api.deliveries(target, { eventId: "private" })
    ).resolves.toMatchObject([{ cancelled: "vetoed" }]);
  });

  it("only accepts registered choices and rejects a mixed invalid profile update atomically", async () => {
    const { api } = await garden(database(), { catalog, digests: [schedule] });
    const profile = api.subscriptions();
    const original = await profile.matrix("fern");

    const toggle = { subscription: "plants", enabled: false };

    await expect(
      profile.update("fern", [toggle, { channel: "mail", intervalMinutes: 30 }])
    ).rejects.toThrow("interval");

    await expect(
      profile.update("fern", { channel: "inbox", intervalMinutes: 15 })
    ).rejects.toThrow("digest channel");

    await expect(
      profile.update("fern", {
        ...toggle,
        channel: "mail",
        intervalMinutes: 15,
      })
    ).rejects.toThrow("interval");

    await expect(profile.matrix("fern")).resolves.toStrictEqual(original);

    const changed = await profile.update("fern", [
      toggle,
      { channel: "mail", intervalMinutes: 60 },
    ]);

    expect(changed).toMatchObject({
      subscriptions: [{ enabled: false }],
      channels: [
        { id: "inbox" },
        { id: "mail", digest: { intervalMinutes: 60 } },
      ],
    });
  });

  it("enforces fixed policies and falls back when the application retires a choice", async () => {
    const db = database();

    const { api, service, tenant, clock } = await garden(db, {
      catalog,
      digests: [schedule],
    });

    await api
      .subscriptions()
      .update("fern", { channel: "mail", intervalMinutes: 60 });

    const options = {
      db,
      catalog,
      now: () => clock.time,
      types: [gardenType("sprout"), gardenType("harvest")],
      groups: [group],
    };

    const fixed = withNotifications(service.chat, {
      ...options,
      digests: [summary],
    }).forTenant(tenant);

    await expect(
      fixed
        .subscriptions()
        .update("fern", { channel: "mail", intervalMinutes: 15 })
    ).rejects.toThrow("interval");

    const matrix = await fixed.subscriptions().matrix("fern");

    expect(matrix.channels[1]).not.toHaveProperty("digest");

    const changed = withNotifications(service.chat, {
      ...options,
      digests: [{ ...schedule, choices: [0, 15] }],
    }).forTenant(tenant);

    const fresh = await changed.subscriptions().matrix("fern");

    expect(fresh.channels[1]?.digest).toStrictEqual({
      intervalMinutes: 15,
      choices: [0, 15],
    });
    await changed.notify(note("new"));

    await expect(changed.deliveries(target)).resolves.toMatchObject([
      { dueAt: 15 * minute },
    ]);
  });

  it("rejects duplicate or unsupported digest channels at registration", async () => {
    const db = database();

    const { service } = await garden(db);

    const register = (...digests: DigestDefinition[]) =>
      withNotifications(service.chat, {
        db,
        types: [gardenType("sprout")],
        groups: [group],
        digests,
      });

    expect(() => register(summary, summary)).toThrow("Duplicate digest");

    expect(() => register({ ...summary, channel: "inbox" })).toThrow(
      "No notification type"
    );
  });

  it.each([
    { intervalMinutes: 0 },
    { intervalMinutes: -1 },
    { intervalMinutes: 1.5 },
    { choices: [0, 15, 15] },
    { choices: [0, 60] },
    { choices: [0, 15, Number.NaN] },
  ])("rejects invalid intervals and choices %o", async (invalid) => {
    const db = database();

    const { service } = await garden(db);

    expect(() =>
      withNotifications(service.chat, {
        db,
        types: [gardenType("sprout")],
        groups: [group],
        digests: [{ ...summary, ...invalid }],
      })
    ).toThrow(/interval|default/iu);
  });
});
