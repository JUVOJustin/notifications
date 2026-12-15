import { registerNotificationElements } from "@juvojustin/notifications/elements";
import type {
  DigestChange,
  PreferenceMatrix,
  PreferenceChange,
} from "@juvojustin/notifications/elements";

declare const initialMatrix: PreferenceMatrix;

registerNotificationElements();

const profile = document.querySelector("notification-preferences");
const single = document.querySelector("notification-subscription");
const views = document.querySelector("fieldset");
const reset = document.querySelector("button");

if (!profile || !single || !views || !reset) {
  throw new Error("Missing example controls");
}

const panels = [profile, single];
let matrix = structuredClone(initialMatrix);

// The offline preview shares a temporary copy. Connect save to an authenticated server in an application.
const save = (change: PreferenceChange) => {
  const updated = structuredClone(matrix);

  const row = updated.subscriptions.find(
    (item) => item.id === change.subscription
  );

  const choice = change.channel
    ? row?.channels.find((channel) => channel.id === change.channel)
    : row;

  if (!choice || choice.required) {
    throw new Error("This setting cannot be edited");
  }

  choice.enabled = change.enabled;
  matrix = updated;

  return Promise.resolve(updated);
};

const saveDigest = (change: DigestChange) => {
  const updated = structuredClone(matrix);

  const digest = updated.channels.find(
    ({ id }) => id === change.channel
  )?.digest;

  if (!digest?.choices.includes(change.intervalMinutes)) {
    throw new Error("Unknown digest interval");
  }

  digest.intervalMinutes = change.intervalMinutes;
  matrix = updated;

  return Promise.resolve(updated);
};

const synchronize = (event: Event) => {
  for (const other of panels) {
    if (other !== event.currentTarget) {
      other.matrix = matrix;
    }
  }
};

for (const panel of panels) {
  panel.labels = { automatic: "", saved: "Auswahl übernommen." };
  panel.matrix = matrix;
  panel.save = save;
  panel.addEventListener("notification-change", synchronize);
}

profile.saveDigest = saveDigest;

profile.addEventListener("notification-digest-change", synchronize);

reset.addEventListener("click", () => {
  matrix = structuredClone(initialMatrix);

  for (const panel of panels) {
    panel.matrix = matrix;
  }
});

views.addEventListener("change", (event) => {
  const input = event.target;

  if (input instanceof HTMLInputElement && input.checked) {
    profile.hidden = input.value === "single";
    single.hidden = !profile.hidden;
    profile.setAttribute("layout", input.value);
  }
});
