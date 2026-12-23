import { describe, expect, it, vi } from "vitest";

import {
  createNotifications,
  defineNotification,
  withNotifications,
} from "../src/index.js";
import type { Database, Options } from "../src/index.js";
import {
  garden,
  gardenType,
  minute,
  note,
  parse,
  target,
  user,
} from "./garden.js";

const watering = defineNotification({
  id: "watering",
  parse,
  inbox: { render: ({ data }) => ({ title: data.plant }) },
  channels: {
    mail: { render: ({ data }) => data.plant },
    push: { render: ({ data }) => `Water ${data.plant}` },
  },
});

const frost = defineNotification({
  id: "frost",
  parse,
  channels: {
    mail: { digest: false, render: ({ data }) => `Protect ${data.plant}` },
  },
});

const setup = {
  types: [gardenType("sprout"), gardenType("harvest"), watering, frost],
  catalog: {
    channels: [
      { id: "inbox", label: "Inbox" },
      { id: "mail", label: "Email" },
      { id: "push", label: "Push" },
    ],
    subscriptions: [
      { id: "seeds", label: "Seeds", types: ["sprout"] },
      { id: "crops", label: "Crops", types: ["harvest"] },
      { id: "care", label: "Plant care", types: ["watering", "frost"] },
    ],
  },
  digests: [
    {
      channel: "mail",
      intervalMinutes: 15,
      choices: [0, 15, 60],
      render: ({
        intervalMinutes,
        startsAt,
        endsAt,
        entries,
        target: audience,
      }) => {
        const period = `${intervalMinutes}m [${startsAt / minute},${endsAt / minute})`;
        const posts = entries.map(({ post }) => post).join(" + ");

        return `${period} ${audience.kind === "shared" ? "Team " : ""}${posts}`;
      },
    },
  ],
} satisfies Partial<Options>;

export const scheduledDigestTests = (connect: () => Database) => {
  describe("Scheduled digests", () => {
    it("closes on clock boundaries across subscriptions and retains each entry's full grace period", async () => {
      const { api, clock, record } = await garden(connect(), setup);
      clock.time = 67 * minute;
      await api.notify(note("sage"));
      clock.time = 70 * minute;
      await api.notify(note("lime", "harvest", "patio"));
      // The first harvest has five minutes before close. The next one lacks one millisecond.
      clock.time += 1;
      await api.notify(note("pear", "harvest", "patio"));
      clock.time = 75 * minute - 1;
      await api.notify(note("iris", "watering"));
      await expect(api.dispatchDue()).resolves.toStrictEqual([]);

      clock.time += 1;
      await api.notify(note("basil", "watering"));
      await api.dispatchDue();
      expect(record.posts).toMatchObject([
        { message: "15m [60,75) en/sprout/sage + en/harvest/lime + iris" },
      ]);
      await expect(
        api.deliveries(target, { eventId: "pear" })
      ).resolves.toMatchObject([
        {
          status: "pending",
          dueAt: 90 * minute,
          digest: {
            intervalMinutes: 15,
            startsAt: 75 * minute,
            endsAt: 90 * minute,
          },
        },
      ]);

      clock.time = 90 * minute;
      await api.dispatchDue();
      expect(record.posts.slice(1)).toMatchObject([
        { message: "15m [75,90) en/harvest/pear + basil" },
      ]);
    });

    it("applies a person's hourly choice to stored and explicit recipients in the same context", async () => {
      const { api, clock, record } = await garden(connect(), setup);
      const north = api.subscriptions("north");
      await north.upsertMembers("seeds", [user(), user("bay", "de")]);
      await north.update("fern", { channel: "mail", intervalMinutes: 60 });
      const { channels } = await north.matrix("fern");
      expect(channels.find(({ id }) => id === "mail")?.digest).toStrictEqual({
        intervalMinutes: 60,
        choices: [0, 15, 60],
      });

      clock.time = 7 * minute;
      await north.notify({
        eventId: "mint",
        type: "sprout",
        data: { plant: "mint", bed: "pond" },
      });
      clock.time = 15 * minute;
      await api.dispatchDue();
      expect(record.posts).toMatchObject([
        { threadId: "record:bay", message: "15m [0,15) de/sprout/mint" },
      ]);

      clock.time = 21 * minute;
      await north.notify(note("lime", "harvest"));
      clock.time = 60 * minute - 1;
      await expect(api.dispatchDue()).resolves.toStrictEqual([]);
      clock.time += 1;
      await api.dispatchDue();
      expect(record.posts.slice(1)).toMatchObject([
        {
          threadId: "record:fern",
          message: "60m [0,60) en/sprout/mint + en/harvest/lime",
        },
      ]);
    });

    it("lets a person opt in per channel without delaying the same route on other channels", async () => {
      const { api, clock, record } = await garden(connect(), {
        ...setup,
        digests: ["mail", "push"].map((channel) => ({
          channel,
          intervalMinutes: 0,
          choices: [0, 15, 60],
          render: ({ channel: name, entries }) =>
            `${name} · ${entries.map((entry) => entry.post).join(", ")}`,
        })),
      });

      const person = user();
      const sameRoute = { mail: person.routes.mail, push: person.routes.mail };
      const people = [{ ...person, routes: sameRoute }];
      const profile = api.subscriptions();

      await profile.update("fern", { channel: "push", intervalMinutes: 60 });
      await api.notify({ ...note("ivy", "watering"), users: people });
      await api.dispatchDue();
      expect(record.posts).toMatchObject([{ message: "ivy" }]);

      await profile.update("fern", { channel: "mail", intervalMinutes: 15 });
      clock.time = 46 * minute;
      await api.notify({ ...note("mint", "watering"), users: people });
      clock.time = 60 * minute;
      await api.dispatchDue();

      expect(record.posts).toHaveLength(3);
      expect(record.posts.slice(1)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ message: "mail · mint" }),
          expect.objectContaining({ message: "push · Water ivy, Water mint" }),
        ])
      );
    });

    it("warns once when a push adapter receives a scheduled summary", async () => {
      const warnings: string[] = [];

      const { api, clock, record } = await garden(connect(), {
        ...setup,
        onPushDigestWarning: (message) => {
          warnings.push(message);
          throw new Error("Logger unavailable");
        },
        digests: [
          {
            channel: "push",
            intervalMinutes: 15,
            render: ({ entries }) =>
              `push · ${entries.map(({ post }) => post).join(", ")}`,
          },
        ],
      });

      Object.assign(record, { deliveryKind: "push" });
      const person = user();
      const push = [{ adapter: "record", threadId: "record:browser" }];

      await api.notify({
        ...note("ivy", "watering"),
        users: [{ ...person, routes: { push } }],
      });
      clock.time = 15 * minute;
      await api.dispatchDue();
      await api.notify({
        ...note("mint", "watering"),
        eventId: "mint-2",
        users: [{ ...person, routes: { push } }],
      });
      clock.time = 30 * minute;
      await api.dispatchDue();

      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('adapter "record"');
      expect(record.posts).toMatchObject([
        { message: "push · Water ivy" },
        { message: "push · Water mint" },
      ]);
    });

    it("only warns for opted-in push registrations after reservation", async () => {
      const db = connect();
      const { record, clock, tenant } = await garden(db);

      const options = {
        db,
        types: [watering],
        now: () => clock.time,
        digests: [
          { channel: "push", intervalMinutes: 15, render: () => "Water" },
        ],
      };

      const push = ["one", "two"].map((adapter) => ({
        adapter,
        threadId: "record:browser",
      }));

      const notify = (eventId: string) => ({
        ...note(eventId, "watering"),
        users: [{ ...user(), routes: { push } }],
      });

      const service = await createNotifications({
        ...options,
        chat: {
          adapters: { one: record, two: record },
          userName: "Example garden",
          logger: "silent",
        },
      });

      const defaults = service.forTenant(tenant);
      const warnings: string[] = [];

      const diagnostics = withNotifications(service.chat, {
        ...options,
        onPushDigestWarning: (message) => {
          warnings.push(message);

          return Promise.reject(new Error("Async logger unavailable"));
        },
      }).forTenant(tenant);

      const warn = vi.spyOn(console, "warn");

      try {
        await diagnostics.notify(notify("plain"));
        clock.time += 15 * minute;
        await diagnostics.dispatchDue();
        Object.assign(record, { deliveryKind: "push" });
        await defaults.notify(notify("default"));
        clock.time += 15 * minute;
        await defaults.dispatchDue();
        await diagnostics.notify(notify("enabled"));
        clock.time += 15 * minute;
        expect(warnings).toHaveLength(0);
        await diagnostics.dispatchDue();
        expect(warn).not.toHaveBeenCalled();
        expect(warnings).toHaveLength(2);
        expect(warnings).toContainEqual(
          expect.stringContaining('adapter "one"')
        );
        expect(warnings).toContainEqual(
          expect.stringContaining('adapter "two"')
        );
        expect(record.posts).toHaveLength(6);
      } finally {
        warn.mockRestore();
        await service.close();
      }
    });

    it("keeps queued work on its original schedule when a person resumes normal grouped delivery", async () => {
      const { api, clock, record } = await garden(connect(), setup);
      await api.notify(note("seed"));
      await api
        .subscriptions()
        .update("fern", { channel: "mail", intervalMinutes: 0 });
      clock.time = minute;
      await api.notify(note("shoot"));
      clock.time = 2 * minute;
      await api.notify(note("fruit", "harvest"));
      clock.time = 7 * minute;
      await api.dispatchDue();
      expect(record.posts).toMatchObject([
        { message: "en/sprout/shoot + en/harvest/fruit" },
      ]);
      clock.time = 15 * minute;
      await api.dispatchDue();
      expect(record.posts.slice(1)).toMatchObject([
        { message: "15m [0,15) en/sprout/seed" },
      ]);
    });

    it("removes read and opted-out entries and skips an empty period", async () => {
      const { api, clock, record } = await garden(connect(), setup);
      const read = await api.notify(note("rose"));
      await api.notify(note("fig", "harvest"));
      await api.notify(note("elm"));
      const inbox = api.inbox("fern");
      await inbox.markRead(read.items.map(({ id }) => id));
      await api.subscriptions().update("fern", {
        subscription: "crops",
        channel: "mail",
        enabled: false,
      });
      clock.time = 15 * minute;
      await api.dispatchDue();
      expect(record.posts).toMatchObject([
        { message: "15m [0,15) en/sprout/elm" },
      ]);
      await expect(
        api.deliveries(target, { eventId: "rose" })
      ).resolves.toMatchObject([{ status: "cancelled", cancelled: "read" }]);
      await expect(
        api.deliveries(target, { eventId: "fig" })
      ).resolves.toMatchObject([
        { status: "cancelled", cancelled: "opted-out" },
      ]);

      const last = await api.notify(note("oak"));
      await inbox.markRead(last.items.map(({ id }) => id));
      clock.time = 30 * minute;
      await api.dispatchDue();
      expect(record.attempts).toHaveLength(1);
    });

    it("delivers other channels and exempt types independently of scheduled mail", async () => {
      const { api, clock, record } = await garden(connect(), setup);
      const person = user();
      const push = [{ adapter: "record", threadId: "record:browser" }];
      await api.notify({
        ...note("ivy", "watering"),
        users: [{ ...person, routes: { ...person.routes, push } }],
      });
      await expect(api.inbox("fern").unreadCount()).resolves.toBe(1);
      await api.dispatchDue();
      await api.notify(note("sage", "frost"));
      await api.dispatchDue();
      expect(record.posts).toMatchObject([
        { threadId: "record:browser", message: "Water ivy" },
        { threadId: "record:fern", message: "Protect sage" },
      ]);
      clock.time = 15 * minute;
      await api.dispatchDue();
      expect(record.posts.slice(2)).toMatchObject([
        { threadId: "record:fern", message: "15m [0,15) ivy" },
      ]);
    });

    it("keeps equal routes separate across contexts and shared targets even after a late dispatch", async () => {
      const { api, clock, record } = await garden(connect(), setup);
      const north = api.subscriptions("north");
      await north.notify({ ...note("mint", "watering"), shared: [user()] });
      await api.subscriptions("south").notify(note("sage", "watering"));
      clock.time = 16 * minute;
      await north.notify(note("pear", "watering"));
      clock.time = 35 * minute;
      await api.dispatchDue();
      expect(record.posts).toHaveLength(4);
      expect(record.posts.slice(0, 3)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ message: "15m [0,15) mint" }),
          expect.objectContaining({ message: "15m [0,15) Team mint" }),
          expect.objectContaining({ message: "15m [0,15) sage" }),
        ])
      );
      expect(record.posts.at(-1)).toMatchObject({
        message: "15m [15,30) pear",
      });
      await expect(api.dispatchDue()).resolves.toStrictEqual([]);
    });
  });
};
