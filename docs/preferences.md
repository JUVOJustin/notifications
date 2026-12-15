# Notification preferences in your own UI

The `@juvojustin/notifications/preferences` entry point manages a preference matrix and saves changes. It imports no framework, DOM, styles, transport or server code. Use one store per signed-in user and context. Share it across the settings page and any individual topic controls.

## Migrating from 0.3.0 to 0.4.0

This is a breaking change for consumers of `@juvojustin/notifications/elements`. The two custom elements, their registration function, styles and events now live only in the [offline example](https://github.com/JUVOJustin/notifications/tree/main/examples/profile). Version 0.3.0 retains its original API. Server APIs and database tables are unchanged.

1. Import the preference types and `createPreferenceStore` from `@juvojustin/notifications/preferences`.
2. Pass the existing `matrix`, `save` and `saveDigest` values into the factory. Replace the tags with your own composition of existing controls.
3. Listen for changes with `subscribe`. To react to a successful save, check the boolean result of `await preferences.update(change)` or read `change` from a saved snapshot.

## Connection to the application

Load the [matrix](subscriptions.md) from your server. Derive the tenant, context and person from the authenticated request. Your application handles authorization, input validation, CSRF protection and device registration. A disabled control is a presentation choice. Enforce all permissions on the server.

```ts
import { createPreferenceStore } from "@juvojustin/notifications/preferences";

const preferences = createPreferenceStore({ matrix, save, saveDigest });

const unsubscribe = preferences.subscribe(() =>
  render(preferences.getSnapshot())
);
render(preferences.getSnapshot());

// Use these in separate event handlers.
await preferences.update({ subscription: "sprouts", enabled: true });
await preferences.update({
  subscription: "sprouts",
  channel: "mail",
  enabled: true,
});
await preferences.update({ channel: "mail", intervalMinutes: 15 });

// When the view is removed
unsubscribe();
```

Both callbacks receive one change and return a promise of the complete updated matrix. Omit `save` or `saveDigest` to make the corresponding controls read-only. Treat snapshots as immutable. The store keeps the last confirmed choices visible during a save and rejects overlapping writes. A failed save exposes the attempted change and keeps the previous matrix. The application supplies the error text. Reload from the server if the outcome is uncertain.

- `getSnapshot()` returns the same object until a change. It contains `matrix`, a status of `idle`, `saving`, `saved` or `failed`, and the attempted `change` for all but `idle`. An absent matrix means loading.
- `canUpdate(change)` checks editability against the current matrix, handlers and save status. Pausing a topic retains its channel choices. A required topic can still have optional channels. Use only the [digest intervals](digests.md) offered by each channel.
- `update(change)` resolves to `true` when a server result is applied. It returns `false` for blocked changes, failures and obsolete responses.
- `replace({})` clears the store before switching users. Call `replace({ matrix, save, saveDigest })` with the full new configuration. Replacement ignores late responses. Your application owns cancellation of network requests.

## Compose React and UI SDK controls

Create the store once outside the render cycle for the active user. For server rendering, scope it to the request and initialize the browser with the same snapshot. The application chooses layout, labels, icons, focus styles and error messages. This example uses the application's React and UI SDK installations.

```tsx
import type { createPreferenceStore } from "@juvojustin/notifications/preferences";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import { useSyncExternalStore } from "react";

type PreferenceStore = ReturnType<typeof createPreferenceStore>;

export function Preferences({ preferences }: { preferences: PreferenceStore }) {
  const { matrix, status } = useSyncExternalStore(
    preferences.subscribe,
    preferences.getSnapshot,
    preferences.getSnapshot
  );
  if (!matrix) return <p role="status">Loading preferences…</p>;

  return (
    <section aria-label="Notifications">
      <p role="status">
        {status === "saving" && "Saving…"}
        {status === "failed" && "Could not save. Try again."}
        {status === "saved" && "Saved"}
      </p>
      {matrix.channels.map(({ id, label, digest }) => {
        if (!digest || digest.choices.length < 2) return null;
        const change = { channel: id, intervalMinutes: digest.intervalMinutes };
        return (
          <SegmentedControl
            key={id}
            aria-label={label + " delivery schedule"}
            disabled={!preferences.canUpdate(change)}
            value={String(digest.intervalMinutes)}
            onValueChange={(value) => {
              if (value != null) {
                void preferences.update({
                  channel: id,
                  intervalMinutes: Number(value),
                });
              }
            }}
          >
            {digest.choices.map((minutes) => (
              <SegmentedControlItem key={minutes} value={String(minutes)}>
                {minutes === 0 ? "Standard" : minutes + " min"}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        );
      })}
      {matrix.subscriptions.map((row) => {
        const choices = [
          {
            label: "Receive updates",
            enabled: row.enabled,
            channel: undefined,
          },
          ...row.channels.map(({ id, enabled }) => ({
            label: matrix.channels.find((c) => c.id === id)?.label ?? id,
            enabled,
            channel: id,
          })),
        ];
        return (
          <fieldset key={row.id}>
            <legend>{row.label}</legend>
            {choices.map(({ label, enabled, channel }) => {
              const change = {
                subscription: row.id,
                channel,
                enabled: !enabled,
              };
              return (
                <Checkbox
                  key={channel === undefined ? "topic" : "channel-" + channel}
                  checked={enabled}
                  disabled={!preferences.canUpdate(change)}
                  onCheckedChange={() => void preferences.update(change)}
                >
                  <CheckboxIndicator>✓</CheckboxIndicator>
                  {label}
                </Checkbox>
              );
            })}
          </fieldset>
        );
      })}
    </section>
  );
}
```
