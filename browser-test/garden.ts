import type { PreferenceMatrix } from "@juvojustin/notifications/preferences";

export const garden = {
  channels: [
    { id: "inbox", label: "Inbox" },
    { id: "mail", label: "Email" },
    { id: "push", label: "Browser" },
  ],
  subscriptions: [
    {
      id: "sprouts",
      label: "Seedlings",
      description: "When a new sprout is ready to transplant.",
      group: "Greenhouse",
      enabled: true,
      required: false,
      channels: [
        { id: "inbox", enabled: true, required: false },
        { id: "mail", enabled: false, required: false },
        { id: "push", enabled: true, required: false },
      ],
    },
    {
      id: "watering",
      label: "Watering reminders",
      description: "When the soil needs water.",
      group: "Greenhouse",
      enabled: false,
      required: false,
      channels: [
        { id: "inbox", enabled: true, required: false },
        { id: "mail", enabled: true, required: false },
        { id: "push", enabled: false, required: false },
      ],
    },
    {
      id: "frost",
      label: "Frost warnings",
      description: "When overnight temperatures could damage plants.",
      group: "Greenhouse",
      enabled: true,
      required: true,
      channels: [
        { id: "inbox", enabled: true, required: true },
        { id: "mail", enabled: false, required: false },
        { id: "push", enabled: true, required: false },
      ],
    },
    {
      id: "harvest",
      label: "Harvest calendar",
      description: "A weekly roundup of fruit ready to pick.",
      group: "Orchard",
      enabled: true,
      required: false,
      channels: [
        { id: "inbox", enabled: false, required: false },
        { id: "mail", enabled: true, required: false },
      ],
    },
  ],
} satisfies PreferenceMatrix;
