import { expect } from "vitest";

import { migrationData } from "../src/migration-data.js";
import { checkMigrations } from "../src/migrations.js";
import type { Database } from "../src/storage.js";
import { sql } from "../src/values.js";
import { garden, minute, target, user } from "./garden.js";

/** A v0.2 installation with a saved preference, a member, a read item and a pending group delivery. */
export const upgradeToDigests = async (db: Database) => {
  const versions = migrationData[db.dialect].slice(0, 2);
  const routes = JSON.stringify(user().routes);

  expect(versions.map(({ checksum }) => checksum)).toStrictEqual([
    "caa31570dac6748c0e038aac11023fe2ca54a94847340f6c686d772694e74f05",
    "cc18379149e1f28afe63b6eb6d7f06522b9036687ed8d7e59e1d2014470b9c94",
  ]);

  await db.batch([
    sql(
      "CREATE TABLE nt_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL)"
    ),
    ...versions.flatMap(({ version, name, checksum, statements }) => [
      sql("INSERT INTO nt_migrations VALUES (?,?,?)", version, name, checksum),
      ...statements.map((statement) => sql(statement)),
    ]),
    sql(
      "INSERT INTO nt_members VALUES ('park','north','plants','fern','en',?)",
      routes
    ),
    sql(
      "INSERT INTO nt_choices VALUES ('park','north','fern','plants','inbox',0)"
    ),
    sql(
      "INSERT INTO nt_events VALUES ('park','old','sprout','sample',?,0)",
      JSON.stringify({ plant: "mint", bed: "plot" })
    ),
    sql(
      "INSERT INTO nt_items (tenant,id,event_id,audience,owner_id,locale,created_at) VALUES ('park','item','old','user','fern','en',0)"
    ),
    sql(
      "INSERT INTO nt_item_subscriptions VALUES ('park','item','north','plants')"
    ),
    sql(
      "INSERT INTO nt_events VALUES ('park','read','sprout','sample',?,0)",
      JSON.stringify({ plant: "thyme", bed: "plot" })
    ),
    sql(
      `INSERT INTO nt_items (tenant,id,event_id,audience,owner_id,locale,content,created_at,read_at)
      VALUES ('park','read-item','read','user','fern','en',?,0,?)`,
      JSON.stringify({ title: "en/thyme" }),
      minute
    ),
    sql(`INSERT INTO nt_batches (tenant,id,series,group_id,closes_at,due_at,interval_ms,status,updated_at)
      VALUES ('park','batch','plot','garden',300000,300000,0,'pending',0)`),
    sql(
      `INSERT INTO nt_deliveries (tenant,id,item_id,batch_id,channel,thread_id,unless_read)
      VALUES ('park','delivery','item','batch','mail',?,1)`,
      JSON.stringify({ adapter: "record", threadId: "record:fern" })
    ),
  ]);

  await expect(checkMigrations(db)).resolves.toStrictEqual({
    current: 2,
    latest: 4,
    pending: ["0003_digests.sql", "0004_inbox_states.sql"],
  });

  const { service, clock, record } = await garden(db, {
    catalog: {
      channels: [
        { id: "inbox", label: "Inbox" },
        { id: "mail", label: "Email" },
      ],
      subscriptions: [{ id: "plants", types: ["sprout"], label: "Plants" }],
    },
    digests: [
      {
        channel: "mail",
        intervalMinutes: 15,
        render: ({ entries }) =>
          `Collected ${entries.map(({ post }) => post).join(", ")}`,
      },
    ],
  });

  try {
    const api = service.forTenant("park");

    await api.subscriptions("north").notify({
      type: "sprout",
      eventId: "new",
      data: { plant: "basil", bed: "plot" },
    });
    await expect(api.inbox("fern").unreadCount()).resolves.toBe(0);
    await expect(api.inbox("fern").unseenCount()).resolves.toBe(0);
    const { items } = await api.inbox("fern").list();
    expect(items).toMatchObject([
      { eventId: "read", seenAt: minute, readAt: minute, dismissedAt: null },
    ]);
    clock.time = 5 * minute;
    await api.dispatchDue();
    await expect(
      api.deliveries(target, { eventId: "old" })
    ).resolves.toMatchObject([
      { id: "delivery", batchId: "batch", status: "accepted" },
    ]);
    clock.time = 15 * minute;
    await api.dispatchDue();
    expect(record.posts).toMatchObject([
      { message: "en/sprout/mint" },
      { message: "Collected en/sprout/basil" },
    ]);
  } finally {
    await service.close();
  }
};
