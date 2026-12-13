import type { SqlValue, Statement } from "./storage.js";

export const sql = (text: string, ...params: SqlValue[]) =>
  ({
    sql: text,
    params,
  }) satisfies Statement;

export const key = (value: string, label = "ID") => {
  if (!value?.trim() || value.includes("\0") || value.length > 1024) {
    throw new TypeError(`Invalid ${label}`);
  }

  return value;
};

export const integer = (
  value: number,
  label: string,
  minimum = 0,
  maximum = Number.MAX_SAFE_INTEGER
) => {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(`Invalid ${label}`);
  }

  return value;
};

export const encode = <T>(input: T) => {
  const serialized = JSON.stringify(
    input,
    function validate(
      // oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- The replacer receives the unvalidated parent, including objects with toJSON methods.
      this: Record<string, unknown>,
      name: string,
      // oxlint-disable-next-line anti-slop/no-unknown-parameters -- A JSON replacer checks every nested input before serialization.
      value: unknown
    ) {
      if (!Object.is(this[name], value)) {
        throw new TypeError("Store plain JSON instead of custom toJSON values");
      }

      if (value === null || Array.isArray(value)) {
        return value;
      }

      // oxlint-disable-next-line anti-slop/no-runtime-typeof -- Reject silent JSON data loss for non-finite numbers, symbols, functions and undefined.
      switch (typeof value) {
        case "string":
        case "boolean": {
          return value;
        }

        case "number": {
          if (Number.isFinite(value)) {
            return value;
          }

          break;
        }

        case "object": {
          if (
            Object.getPrototypeOf(value) === Object.prototype ||
            Object.getPrototypeOf(value) === null
          ) {
            return value;
          }

          break;
        }

        default: {
          break;
        }
      }

      throw new TypeError("Notification data must be JSON serializable");
    }
  );

  return serialized;
};

export const digest = async <T>(input: T) => {
  const bytes = new TextEncoder().encode(encode(input));
  const result = await crypto.subtle.digest("SHA-256", bytes);

  return Array.from(new Uint8Array(result), (value) =>
    value.toString(16).padStart(2, "0")
  ).join("");
};

export const indexById = <T extends { id: string }>(
  values: readonly T[],
  label: string
) => {
  const map = new Map<string, T>();

  for (const value of values) {
    const id = key(value.id, label);

    if (map.has(id)) {
      throw new TypeError(`Duplicate ${label}: ${id}`);
    }

    map.set(id, value);
  }

  return map;
};

export const lookup = <T>(
  map: ReadonlyMap<string, T>,
  id: string,
  label: string
) => {
  const entry = map.get(id);

  if (!entry) {
    throw new Error(`Unknown ${label}: ${id}`);
  }

  return entry;
};
