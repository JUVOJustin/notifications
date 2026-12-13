import { createNotifications, defineNotification } from "../src/index.js";
import type {
  Database,
  Options,
  DeliveryGroup,
  Recipient,
  NotificationEvent,
} from "../src/index.js";
import { migrate } from "../src/migrations.js";
import { recordingAdapter } from "../src/testing.js";
import type { RecordingOptions } from "../src/testing.js";

export const minute = 60_000;

export const user = (id = "fern", locale = "en") =>
  ({
    id,
    locale,
    routes: { mail: [{ adapter: "record", threadId: `record:${id}` }] },
  }) satisfies Recipient;

export const target = { kind: "user", id: "fern" } as const;

export const note = (eventId: string, type = "sprout", bed = "orchard") => ({
  type,
  eventId,
  users: [user()],
  data: { bed, plant: eventId },
});

export const parse = (input: NotificationEvent["data"]) => {
  if (
    !input ||
    !(input instanceof Object) ||
    !("plant" in input) ||
    !("bed" in input)
  ) {
    throw new TypeError("Expected a plant and a bed");
  }

  return { plant: String(input.plant), bed: String(input.bed) };
};

export const gardenType = (id: string) =>
  defineNotification({
    id,
    parse,
    inbox: {
      groupBy: ({ data }) => data.bed,
      render: ({ data, locale }) => ({
        title: `${locale}/${data.plant}`,
        body: data.bed,
        actions: [{ id: "visit", label: "View bed", url: "/garden" }],
      }),
    },
    channels: {
      mail: {
        delayMs: 5 * minute,
        group: { id: "garden", key: ({ data }) => data.bed },
        render: ({ data, locale, type }) => `${locale}/${type}/${data.plant}`,
      },
    },
  });

export const group: DeliveryGroup = {
  id: "garden",
  channel: "mail",
  windowMs: 5 * minute,
  minIntervalMs: 3 * minute,
  render: ({ entries }) => entries.map((entry) => entry.post).join(" + "),
};

export const garden = async (
  db: Database,
  options: Partial<Options> = {},
  recording: RecordingOptions = {}
) => {
  await migrate(db);
  const clock = { time: 0 };
  const record = recordingAdapter(recording);

  const service = await createNotifications({
    db,
    types: [gardenType("sprout"), gardenType("harvest")],
    groups: [group],
    now: () => clock.time,
    chat: {
      adapters: { record },
      userName: "Example garden",
      logger: "silent",
    },
    ...options,
  });

  const tenant = crypto.randomUUID();
  const api = service.forTenant(tenant);

  return { record, service, api, clock, tenant };
};
