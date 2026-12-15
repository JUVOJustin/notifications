import { describe, expect, it } from "vitest";

import { garden } from "../browser-test/garden.js";
import { createPreferenceProfile } from "../src/profile.js";
import type { PreferenceMatrix } from "../src/profile.js";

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

describe("Headless profile", () => {
  it("shares stable snapshots and stops notifying after unsubscribe", async () => {
    const profile = createPreferenceProfile({
      matrix,
      save: () => Promise.resolve(garden),
    });

    const initial = profile.getSnapshot();
    expect(profile.getSnapshot()).toBe(initial);
    const states: string[] = [];

    const unsubscribe = profile.subscribe(() => {
      states.push(profile.getSnapshot().status);
    });

    await expect(profile.update(topic)).resolves.toBeTruthy();
    expect(profile.getSnapshot().matrix).toBe(garden);
    unsubscribe();
    profile.replace({});
    expect(states).toStrictEqual(["saving", "saved"]);
    expect(profile.getSnapshot().matrix).toBeUndefined();
  });

  it("serializes writes across topics and digests", async () => {
    const request = Promise.withResolvers<PreferenceMatrix>();
    const writes: unknown[] = [];

    const profile = createPreferenceProfile({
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

    const pending = profile.update(topic);
    expect(profile.getSnapshot()).toStrictEqual({
      status: "saving",
      change: topic,
      matrix,
    });
    expect(profile.canUpdate(digest)).toBeFalsy();
    await expect(profile.update(digest)).resolves.toBeFalsy();
    expect(writes).toStrictEqual([topic]);
    request.resolve(garden);
    await expect(pending).resolves.toBeTruthy();
  });

  it("keeps required, paused and unavailable choices locked", async () => {
    const save = () => Promise.resolve(matrix);
    const profile = createPreferenceProfile({ matrix, save, saveDigest: save });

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

    expect(locked.some(profile.canUpdate)).toBeFalsy();
    const results = await Promise.all(locked.map(profile.update));
    expect(results.some(Boolean)).toBeFalsy();
    expect(
      profile.canUpdate({ subscription: "watering", enabled: true })
    ).toBeTruthy();
    expect(
      profile.canUpdate({
        subscription: "frost",
        channel: "mail",
        enabled: true,
      })
    ).toBeTruthy();
  });

  it("supports a loading state and separate permissions for topics and digests", () => {
    const save = () => Promise.resolve(matrix);
    const profile = createPreferenceProfile({ saveDigest: save });
    expect(profile.canUpdate(digest)).toBeFalsy();
    profile.replace({ matrix, saveDigest: save });
    expect(profile.canUpdate(topic)).toBeFalsy();
    expect(profile.canUpdate(digest)).toBeTruthy();
    profile.replace({ matrix, save });
    expect(profile.canUpdate(digest)).toBeFalsy();
  });

  it("keeps the last confirmed matrix after failure and allows a retry", async () => {
    const writes: unknown[] = [];

    const profile = createPreferenceProfile({
      matrix,
      saveDigest(change) {
        writes.push(change);

        if (writes.length === 1) {
          throw new Error("private");
        }

        return Promise.resolve(matrix);
      },
    });

    await expect(profile.update(digest)).resolves.toBeFalsy();
    expect(profile.getSnapshot()).toStrictEqual({
      status: "failed",
      change: digest,
      matrix,
    });
    await expect(profile.update(digest)).resolves.toBeTruthy();
    expect(writes).toStrictEqual([digest, digest]);
    expect(profile.getSnapshot().status).toBe("saved");
  });

  it("discards late successes and failures when switching users", async () => {
    const first = Promise.withResolvers<PreferenceMatrix>();
    const second = Promise.withResolvers<PreferenceMatrix>();

    const profile = createPreferenceProfile({
      matrix,
      save: () => first.promise,
    });

    const earlier = profile.update(topic);
    profile.replace({ matrix, saveDigest: () => second.promise });
    const later = profile.update(digest);
    profile.replace({ matrix: garden });
    const current = profile.getSnapshot();
    first.resolve(matrix);
    second.reject(new Error("obsolete"));
    await expect(earlier).resolves.toBeFalsy();
    await expect(later).resolves.toBeFalsy();
    expect(profile.getSnapshot()).toBe(current);
  });

  it("never forwards an old change to a replacement callback", async () => {
    let called = false;

    const save = () => {
      called = true;

      return Promise.resolve(matrix);
    };

    const profile = createPreferenceProfile({ matrix, save });
    profile.subscribe(() => {
      if (profile.getSnapshot().status === "saving") {
        profile.replace({ matrix: garden, save });
      }
    });
    await expect(profile.update(topic)).resolves.toBeFalsy();
    expect(called).toBeFalsy();
  });
});
