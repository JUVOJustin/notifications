import { describe, expect, it } from "vitest";

import { defineNotification, withNotifications } from "../src/index.js";
import type { Database, SubscriptionCatalog } from "../src/index.js";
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

const frost = defineNotification({
  id: "frost",
  parse,
  inbox: { required: true, render: ({ data }) => ({ title: data.plant }) },
  channels: { push: { render: ({ data }) => data.bed } },
});

const catalog = {
  channels: [
    { id: "inbox", label: "Inbox" },
    { id: "mail", label: (locale) => (locale === "de" ? "E-Mail" : "Email") },
    { id: "push", label: "Browser" },
  ],
  subscriptions: [
    {
      id: "plants",
      label: (locale) => (locale === "de" ? "Pflanzen" : "Plants"),
      description: "Sprouts and harvests",
      group: "Garden",
      types: ["sprout", "harvest"],
    },
    { id: "weather", label: "Weather", types: ["frost"] },
  ],
} satisfies SubscriptionCatalog;

const setup = {
  types: [gardenType("sprout"), gardenType("harvest"), frost],
  catalog,
};

const groupMail = { subscription: "plants", channel: "mail", enabled: false };
const pause = { subscription: "plants", enabled: false };

const announce = (id: string) => ({
  eventId: id,
  type: "sprout",
  data: { bed: "patio", plant: id },
});

export const subscriptionTests = (connect: () => Database) => {
  describe("Subscriptions", () => {
    it("builds a localized matrix, persists channel choices and preserves them across a pause", async () => {
      const db = connect();
      const { api, service, tenant } = await garden(db, setup);
      const settings = api.subscriptions("orchard");
      const matrix = await settings.update("fern", groupMail, "de");
      expect(matrix.channels[1]?.label).toBe("E-Mail");
      expect(matrix.subscriptions[0]).toMatchObject({
        label: "Pflanzen",
        enabled: true,
        channels: [
          { id: "inbox", enabled: true },
          { id: "mail", enabled: false },
        ],
      });
      await settings.update("fern", pause);
      await expect(
        settings.subscribers({ type: "sprout", users: [user()] })
      ).resolves.toStrictEqual([]);

      const reopened = withNotifications(service.chat, {
        db,
        ...setup,
        groups: [group],
      })
        .forTenant(tenant)
        .subscriptions("orchard");

      const restored = await reopened.update(
        "fern",
        { ...pause, enabled: true },
        "de"
      );

      expect(restored).toStrictEqual(matrix);
      await expect(
        reopened.subscribers({ type: "harvest", users: [user()] })
      ).resolves.toMatchObject([
        { id: "fern", channels: ["inbox"], routes: {} },
      ]);
    });
    it("filters supplied candidates or finds stored members without widening an empty list", async () => {
      const { api, record, clock } = await garden(connect(), setup);
      const settings = api.subscriptions("north");
      await settings.upsertMembers("plants", [
        user(),
        user("bay", "de"),
        user("elm"),
      ]);
      await settings.update("fern", groupMail);
      await settings.update("elm", pause);
      await expect(
        settings.subscribers({ subscription: "plants", channel: "mail" })
      ).resolves.toMatchObject([
        { id: "bay", locale: "de", channels: ["mail"] },
      ]);
      await expect(
        settings.subscribers({ type: "sprout", users: [user("sage")] })
      ).resolves.toMatchObject([{ id: "sage" }]);
      const empty = await settings.notify({ ...announce("empty"), users: [] });
      expect(empty.items).toHaveLength(0);
      const sent = await settings.notify(announce("bloom"));
      expect(sent.items).toHaveLength(2);
      clock.time = 5 * minute;
      await api.dispatchDue();
      expect(record.posts).toStrictEqual([
        { kind: "message", threadId: "record:bay", message: "de/sprout/bloom" },
      ]);
    });
    it("rejects an explicitly missing eligibility result to avoid sending to the full directory", async () => {
      const { api } = await garden(connect(), setup);
      const settings = api.subscriptions("orchard");
      await settings.upsertMembers("plants", [user()]);
      await expect(
        settings.notify({ ...announce("incomplete"), users: undefined })
      ).rejects.toThrow("explicit users array");
      await expect(
        settings.subscribers({ type: "sprout", users: undefined })
      ).rejects.toThrow("explicit users array");
      await expect(api.inbox("fern").unreadCount()).resolves.toBe(0);
    });

    it("never infers an audience in the original direct API and applies mapped preferences there too", async () => {
      const { api } = await garden(connect(), setup);
      const settings = api.subscriptions();
      await settings.upsertMembers("plants", [user()]);
      await expect(
        api.notify(announce("no-implicit-send"))
      ).resolves.toMatchObject({ items: [] });
      await settings.update("fern", pause);
      await expect(api.notify(note("muted"))).resolves.toMatchObject({
        items: [],
      });
      await expect(api.getPreference("fern", "harvest")).resolves.toMatchObject(
        { enabled: false }
      );
      await api.setPreference("fern", { type: "sprout", enabled: true });
      await expect(
        settings.subscribers({ type: "harvest" })
      ).resolves.toMatchObject([{ id: "fern" }]);
    });
    it("supports opt-in defaults and leaves individual choices isolated across tenants and contexts", async () => {
      const db = connect();

      const optional = {
        ...catalog,
        subscriptions: catalog.subscriptions.map((topic) => ({
          ...topic,
          enabledByDefault: false,
        })),
      };

      const { api, service } = await garden(db, {
        ...setup,
        catalog: optional,
      });

      const settings = api.subscriptions("private");

      const other = service
        .forTenant(crypto.randomUUID())
        .subscriptions("private");

      await settings.upsertMembers("plants", [user(), user("ivy")]);
      await expect(
        settings.subscribers({ type: "sprout" })
      ).resolves.toStrictEqual([]);
      await settings.update("fern", { subscription: "plants", enabled: true });
      await expect(
        settings.subscribers({ type: "sprout" })
      ).resolves.toMatchObject([{ id: "fern" }]);
      await expect(
        api.subscriptions().subscribers({ type: "sprout", users: [user()] })
      ).resolves.toStrictEqual([]);
      await expect(
        other.subscribers({ type: "sprout", users: [user()] })
      ).resolves.toStrictEqual([]);
      await expect(
        other.subscribers({ type: "sprout" })
      ).resolves.toStrictEqual([]);
    });
    it("rejects a partial invalid update, required controls and unavailable channels", async () => {
      const { api } = await garden(connect(), setup);
      const settings = api.subscriptions();
      const initial = await settings.matrix("fern");
      await expect(
        settings.update("fern", [
          groupMail,
          { subscription: "weather", enabled: false },
        ])
      ).rejects.toThrow("required");
      await expect(
        settings.update("fern", {
          subscription: "weather",
          channel: "inbox",
          enabled: false,
        })
      ).rejects.toThrow("required");
      await expect(
        settings.update("fern", {
          subscription: "plants",
          channel: "push",
          enabled: false,
        })
      ).rejects.toThrow("channel");
      await expect(settings.matrix("fern")).resolves.toStrictEqual(initial);
      await expect(
        settings.notify({ ...announce("bad"), type: "absent" })
      ).rejects.toThrow("Unknown");
    });
    it("cancels a removed member's outstanding personal work only in the matching context", async () => {
      const { api, record, clock } = await garden(connect(), setup);
      const north = api.subscriptions("north");
      const south = api.subscriptions("south");
      await north.upsertMembers("plants", [user()]);
      await south.upsertMembers("plants", [user()]);
      await north.notify({ ...announce("cold"), shared: [user("team")] });
      await south.notify(announce("warm"));
      await north.removeMembers("plants", ["fern"]);
      await expect(
        north.subscribers({ type: "sprout" })
      ).resolves.toStrictEqual([]);
      clock.time = 5 * minute;
      await api.dispatchDue();
      expect(record.posts).toHaveLength(2);
      expect(record.posts).toContainEqual({
        threadId: "record:team",
        kind: "message",
        message: "en/sprout/cold",
      });
      expect(record.posts).toContainEqual({
        threadId: "record:fern",
        kind: "message",
        message: "en/sprout/warm",
      });
      await expect(
        api.deliveries(target, { eventId: "cold" })
      ).resolves.toMatchObject([{ cancelled: "membership-removed" }]);
    });
    it("replays the original directory event after membership changes and never sends it to a new member", async () => {
      const { api } = await garden(connect(), setup);
      const settings = api.subscriptions();
      await settings.upsertMembers("plants", [user()]);
      const original = await settings.notify(announce("seed"));
      await settings.upsertMembers("plants", [user("iris")]);
      await expect(settings.notify(announce("seed"))).resolves.toStrictEqual({
        ...original,
        duplicate: true,
      });
      await expect(api.inbox("iris").unreadCount()).resolves.toBe(0);
      await settings.notify(announce("seed2"));
      await expect(api.inbox("iris").unreadCount()).resolves.toBe(1);
    });
    it("respects earlier per-type opt-outs and cancels pre-catalog jobs on a subscription change", async () => {
      const db = connect();
      const { api, tenant, service, clock, record } = await garden(db);
      await api.notify(note("pre-existing"));
      await api.setPreference("iris", { type: "sprout", enabled: false });

      const upgraded = withNotifications(service.chat, {
        db,
        ...setup,
        groups: [group],
        now: () => clock.time,
      })
        .forTenant(tenant)
        .subscriptions();

      await expect(
        upgraded.subscribers({ type: "harvest", users: [user("iris")] })
      ).resolves.toStrictEqual([]);
      await upgraded.update("fern", groupMail);
      clock.time = 5 * minute;
      await api.dispatchDue();
      expect(record.attempts).toHaveLength(0);
      await expect(api.deliveries(target)).resolves.toMatchObject([
        { cancelled: "opted-out" },
      ]);
    });
    it("preserves unrelated choices during concurrent updates and handles more than 100 candidates", async () => {
      const { api } = await garden(connect(), setup);
      const settings = api.subscriptions("south");
      await Promise.all([
        settings.update("fern", groupMail),
        settings.update("fern", { ...groupMail, channel: "inbox" }),
      ]);

      const users = [
        user(),
        ...Array.from({ length: 105 }, (_, i) => user(`plant-${i}`)),
      ];

      const found = await settings.subscribers({
        subscription: "plants",
        users,
      });

      expect(found).toHaveLength(105);
      expect(found.some((person) => person.id === "fern")).toBeFalsy();
    });
  });
};
