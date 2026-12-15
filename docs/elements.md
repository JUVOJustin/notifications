# Profile controls

Import `@juvojustin/notifications/elements` in the browser. The module has no server or framework imports and leaves registration to your app. Both tags accept the same snapshot and save callback. In an existing profile, place a heading before the control and let the surrounding page supply the typography.

```html
<h2>Notifications</h2>
<notification-preferences>
  Enable JavaScript and reload the page to edit your preferences.
</notification-preferences>
```

```ts
import {
  registerNotificationElements,
  type PreferenceMatrix,
  type SaveDigest,
  type SavePreference,
} from "@juvojustin/notifications/elements";

export function showMyPreferences(
  initial: PreferenceMatrix,
  save: SavePreference,
  saveDigest?: SaveDigest
) {
  registerNotificationElements();
  const panel = document.querySelector("notification-preferences");
  if (panel) {
    panel.matrix = initial;
    panel.save = save;
    panel.saveDigest = saveDigest;
  }
}
```

The host loads the authenticated user's matrix. Its `save(change)` receives a `{ subscription, enabled }` change, with `channel` included for a channel checkbox. Persist the change on the server and return the full updated `Promise<PreferenceMatrix>`. Determine the tenant and user from the authenticated session. The host owns access checks, request validation, CSRF protection and any device registration. Neither tag opens a connection or asks for push permission.

| Placement | Tag |
| --- | --- |
| Full profile | `<notification-preferences>` adapts a table to a stacked list based on its container width and the number of channels. |
| Side panel | `<notification-preferences layout="list">` keeps labels beside their controls at any size. |
| Long catalog | `<notification-preferences layout="compact">` shows the selected channels under each topic. Expand a topic to edit its channel choices. |
| Topic page | `<notification-subscription subscription="plants">` shows just the matching topic. |

A topic switch pauses delivery and retains its saved channel choices. Required options stay locked. The table shows a dash for unavailable channels. The list omits them. The components display a loading message until you set `matrix`. Topic controls are read-only until you set `save`. Use the boolean `disabled` attribute to temporarily prevent all changes.

Each element permits one save at a time. Reject the promise on failure to restore the prior snapshot and show a localized message. If the result is uncertain, reload the snapshot from your server. Replacing `matrix` or either save callback invalidates earlier responses in that element. Clear `matrix` before changing profiles. Your application still owns any in-flight requests. On a successful topic change a bubbling, composed `notification-change` event carries the submitted patch in `detail`. Read `panel.matrix` for the server's result. Keep multiple views in sync from one authoritative profile store.

## Let people choose a summary interval

When a channel offers multiple intervals, the full profile shows a native select above the topics in every layout. Each choice applies to new notifications across the selected topics on that channel. A single-topic view omits these profile-wide controls.

For example, a [channel in the returned matrix](digests.md#save-a-personal-interval) with `digest: { intervalMinutes: 15, choices: [0, 15, 60] }` starts with quarter-hour summaries. Selecting “Hourly” sends `{ channel: "mail", intervalMinutes: 60 }` to `saveDigest` for the mail channel. Choosing zero restores the channel's usual delivery rules, including any delays and grouping. Changing an interval keeps existing topic selections and queued delivery times.

Use the same authenticated server method as for topic changes, `profile.update(userId, change, locale)`. Set `saveDigest` to a callback returning the complete saved matrix. Omit it to keep intervals read-only. Successful changes emit a bubbling, composed `notification-digest-change` event with the submitted patch in `detail`. Both callback types share one pending state.

## Using a React profile

Register on the client and pass the matrix and callback as element properties. This wrapper uses the platform tag map for TypeScript, so the project needs no custom JSX declarations. Give the component a new React `key` when switching profiles. Keep `save` stable between renders.

```tsx
"use client";

import {
  registerNotificationElements,
  type PreferenceMatrix,
  type SaveDigest,
  type SavePreference,
} from "@juvojustin/notifications/elements";
import { useEffect, useRef } from "react";

export function ProfileNotifications({
  matrix,
  save,
  saveDigest,
}: {
  matrix: PreferenceMatrix;
  save: SavePreference;
  saveDigest?: SaveDigest;
}) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    registerNotificationElements();
    const panel = document.createElement("notification-preferences");
    host.current?.append(panel);
    return () => panel.remove();
  }, []);

  useEffect(() => {
    const panel = host.current?.querySelector("notification-preferences");
    if (panel) {
      panel.matrix = matrix;
      panel.save = save;
      panel.saveDigest = saveDigest;
    }
  }, [matrix, save, saveDigest]);

  return <div ref={host} />;
}
```

Keep both callbacks stable and update the parent store with the saved snapshot if other views should reflect the change.

## Language and appearance

Use `lang="de"` for German interface labels. English is the default. Override individual strings through `panel.labels`, including the table caption, the required and paused labels, status messages and empty state. Use `digests` and `digestHint` to customize the summary section and `digestInterval(minutes)` to label each interval, including zero. Supply translated channel names, topic labels, group names and descriptions in the matrix. All copy is rendered as text.

```css
notification-preferences {
  --notification-accent: light-dark(#075c51, #80dfc5);
  --notification-focus: light-dark(#13489b, #b6d2ff);
  --notification-sticky-offset: 3rem;
}

notification-preferences::part(group) {
  font-weight: 700;
}
```

The open shadow roots inherit the host's typeface. Use `color-scheme: light` or `color-scheme: dark` on the tag to match a fixed theme. Other tokens include `--notification-background`, `--notification-text`, `--notification-muted`, `--notification-divider`, `--notification-group` and `--notification-danger`. Available parts are `frame`, `status`, `digests`, `digest` (the interval select), `table`, `group`, `topic`, `disclosure`, `switch`, `track` and `channel`.
