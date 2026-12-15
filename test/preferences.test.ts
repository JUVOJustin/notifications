import { describe, expect, it } from "vitest";

import { garden } from "../browser-test/garden.js";
import { createPreferenceStore } from "../src/preferences.js";
import type { PreferenceMatrix } from "../src/preferences.js";

const matrix: PreferenceMatrix = {
  ...garden,
  channels: [
    { id: "inbox", label: "Inbox" },
    {
      id: "mail",
      label: "Email",
      digest: { intervalMinutes: 0, choices: [0, 15, 60] },
    },
    {
      id: "push",
      label: "Browser",
      digest: { intervalMinutes: 15, choices: [15] },
    },
  ],
};

const topic = { subscription: "sprouts", enabled: false };
const digest = { channel: "mail", intervalMinutes: 60 };

describe("Headless store", () => {
  it("shares stable snapshots and stops notifying after unsubscribe", async () => {
    const store = createPreferenceStore({
      matrix,
      save: () => Promise.resolve(garden),
    });

    const initial = store.getSnapshot();
    expect(store.getSnapshot()).toBe(initial);
    const states: string[] = [];

    const unsubscribe = store.subscribe(() => {
      states.push(store.getSnapshot().status);
    });

    await expect(store.update(topic)).resolves.toBeTruthy();
    expect(store.getSnapshot().matrix).toBe(garden);
    unsubscribe();
    store.replace({});
    expect(states).toStrictEqual(["saving", "saved"]);
    expect(store.getSnapshot().matrix).toBeUndefined();
  });

  it("serializes writes across topics and digests", async () => {
    const request = Promise.withResolvers<PreferenceMatrix>();
    const writes: unknown[] = [];

    const store = createPreferenceStore({
      matrix,
      save(change) {
        writes.push(change);

        return request.promise;
      },
      saveDigest(change) {
        writes.push(change);

        return Promise.resolve(matrix);
      },
    });

    const pending = store.update(topic);
    expect(store.getSnapshot()).toStrictEqual({
      status: "saving",
      change: topic,
      matrix,
    });
    expect(store.canUpdate(digest)).toBeFalsy();
    await expect(store.update(digest)).resolves.toBeFalsy();
    expect(writes).toStrictEqual([topic]);
    request.resolve(garden);
    await expect(pending).resolves.toBeTruthy();
  });

  it("keeps required, paused and unavailable choices locked", async () => {
    const save = () => Promise.resolve(matrix);
    const store = createPreferenceStore({ matrix, save, saveDigest: save });

    const locked = [
      { subscription: "missing", enabled: true },
      { subscription: "frost", enabled: false },
      { subscription: "frost", channel: "inbox", enabled: false },
      { subscription: "watering", channel: "push", enabled: true },
      { subscription: "harvest", channel: "push", enabled: true },
      { ...digest, channel: "inbox" },
      { ...digest, intervalMinutes: 30 },
      { channel: "push", intervalMinutes: 15 },
    ];

    expect(locked.some(store.canUpdate)).toBeFalsy();
    const results = await Promise.all(locked.map(store.update));
    expect(results.some(Boolean)).toBeFalsy();
    expect(
      store.canUpdate({ subscription: "watering", enabled: true })
    ).toBeTruthy();
    expect(
      store.canUpdate({
        subscription: "frost",
        channel: "mail",
        enabled: true,
      })
    ).toBeTruthy();
  });

  it("supports a loading state and separate permissions for topics and digests", () => {
    const save = () => Promise.resolve(matrix);
    const store = createPreferenceStore({ saveDigest: save });
    expect(store.canUpdate(digest)).toBeFalsy();
    store.replace({ matrix, saveDigest: save });
    expect(store.canUpdate(topic)).toBeFalsy();
    expect(store.canUpdate(digest)).toBeTruthy();
    store.replace({ matrix, save });
    expect(store.canUpdate(digest)).toBeFalsy();
  });

  it("keeps the last confirmed matrix after failure and allows a retry", async () => {
    const writes: unknown[] = [];

    const store = createPreferenceStore({
      matrix,
      saveDigest(change) {
        writes.push(change);

        if (writes.length === 1) {
          throw new Error("private");
        }

        return Promise.resolve(matrix);
      },
    });

    await expect(store.update(digest)).resolves.toBeFalsy();
    expect(store.getSnapshot()).toStrictEqual({
      status: "failed",
      change: digest,
      matrix,
    });
    await expect(store.update(digest)).resolves.toBeTruthy();
    expect(writes).toStrictEqual([digest, digest]);
    expect(store.getSnapshot().status).toBe("saved");
  });

  it("discards late successes and failures when switching users", async () => {
    const first = Promise.withResolvers<PreferenceMatrix>();
    const second = Promise.withResolvers<PreferenceMatrix>();

    const store = createPreferenceStore({
      matrix,
      save: () => first.promise,
    });

    const earlier = store.update(topic);
    store.replace({ matrix, saveDigest: () => second.promise });
    const later = store.update(digest);
    store.replace({ matrix: garden });
    const current = store.getSnapshot();
    first.resolve(matrix);
    second.reject(new Error("obsolete"));
    await expect(earlier).resolves.toBeFalsy();
    await expect(later).resolves.toBeFalsy();
    expect(store.getSnapshot()).toBe(current);
  });

  it("never forwards an old change to a replacement callback", async () => {
    let called = false;

    const save = () => {
      called = true;

      return Promise.resolve(matrix);
    };

    const store = createPreferenceStore({ matrix, save });
    store.subscribe(() => {
      if (store.getSnapshot().status === "saving") {
        store.replace({ matrix: garden, save });
      }
    });
    await expect(store.update(topic)).resolves.toBeFalsy();
    expect(called).toBeFalsy();
  });
});
