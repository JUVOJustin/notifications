import type {
  DigestDefinition,
  DigestWindow,
  NotificationType,
} from "./contracts.js";
import type { DigestChange } from "./matrix.js";
import type { Context } from "./runtime.js";
import { integer, key, lookup, sql } from "./values.js";

const minute = 60_000;

// Keep the interval within the signed INTEGER range supported by PostgreSQL.
const minutes = (value: number) =>
  integer(value, "digest interval in minutes", 0, 2_147_483_647);

export const compileDigests = (
  types: ReadonlyMap<string, NotificationType>,
  definitions: readonly DigestDefinition[]
) => {
  const policies = new Map<string, DigestDefinition>();

  for (const definition of definitions) {
    const channel = key(definition.channel, "digest channel");
    const intervalMinutes = minutes(definition.intervalMinutes);
    const { choices } = definition;

    if (policies.has(channel)) {
      throw new TypeError(`Duplicate digest channel: ${channel}`);
    }

    if (
      ![...types.values()].some(
        (type) =>
          type.channels &&
          Object.hasOwn(type.channels, channel) &&
          type.channels[channel]?.digest !== false
      )
    ) {
      throw new TypeError(
        `No notification type supports digests for channel: ${channel}`
      );
    }

    // oxlint-disable-next-line anti-slop/no-runtime-typeof -- JavaScript callers must supply a renderer before we accept their queue.
    if (typeof definition.render !== "function") {
      throw new TypeError("A digest needs a renderer");
    }

    if (choices !== undefined) {
      if (
        !Array.isArray(choices) ||
        choices.length < 2 ||
        !choices.includes(intervalMinutes) ||
        new Set([...choices].map(minutes)).size !== choices.length
      ) {
        throw new TypeError(
          "Digest choices need distinct intervals including the default"
        );
      }
    } else if (intervalMinutes === 0) {
      throw new RangeError("A fixed digest needs a positive interval");
    }

    policies.set(channel, {
      ...definition,
      intervalMinutes,
      choices: choices && [...choices],
    });
  }

  return policies;
};

/** A boundary belongs to the next slot. A delay expiring exactly on a boundary qualifies then. */
export const digestEnd = (
  now: number,
  earliest: number,
  intervalMinutes: number
) => {
  const width = intervalMinutes * minute;
  const eligible = Math.max(now + 1, earliest);

  return integer(Math.ceil(eligible / width) * width, "digest deadline");
};

export const digestWindow = (
  intervalMinutes: number,
  closesAt: number | string
) => {
  const endsAt = Number(closesAt);

  return {
    intervalMinutes,
    startsAt: endsAt - intervalMinutes * minute,
    endsAt,
  } satisfies DigestWindow;
};

export const digestSelections = async (
  ctx: Context,
  scope: string,
  users: readonly string[]
) => {
  const selections = new Map<string, Map<string, number>>();

  if (![...ctx.digests.values()].some((policy) => policy.choices)) {
    return selections;
  }

  // Load overrides in bounded groups, keeping enough free parameters for D1's tenant and scope.
  for (let start = 0; start < users.length; start += 90) {
    const ids = users.slice(start, start + 90);

    // oxlint-disable-next-line no-await-in-loop -- Keep each directory read within one bounded query.
    const rows = await ctx.db.query<{
      owner_id: string;
      channel: string;
      interval_minutes: number;
    }>(
      `SELECT owner_id, channel, interval_minutes FROM nt_digest_choices
       WHERE tenant = ? AND context_id = ? AND owner_id IN (${ids.map(() => "?").join(",")})`,
      [ctx.tenant, scope, ...ids]
    );

    for (const row of rows) {
      // A project may have retired an option since this person last saved their profile.
      if (
        ctx.digests.get(row.channel)?.choices?.includes(row.interval_minutes)
      ) {
        const personal =
          selections.get(row.owner_id) ?? new Map<string, number>();

        personal.set(row.channel, row.interval_minutes);
        selections.set(row.owner_id, personal);
      }
    }
  }

  return selections;
};

export const digestChoice = (
  ctx: Context,
  scope: string,
  user: string,
  input: DigestChange
) => {
  const policy = lookup(ctx.digests, input.channel, "digest channel");

  if (
    "subscription" in input ||
    "enabled" in input ||
    !policy.choices?.includes(input.intervalMinutes)
  ) {
    throw new TypeError("Choose an allowed digest interval for this channel");
  }

  return sql(
    `INSERT INTO nt_digest_choices (tenant,context_id,owner_id,channel,interval_minutes) VALUES (?,?,?,?,?)
     ON CONFLICT (tenant,context_id,owner_id,channel) DO UPDATE SET interval_minutes = excluded.interval_minutes`,
    ctx.tenant,
    scope,
    user,
    policy.channel,
    input.intervalMinutes
  );
};
