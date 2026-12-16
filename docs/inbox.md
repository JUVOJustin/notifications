# Personal inbox

Each personal item stores the rendered inbox content from `inbox.render`: `title`, optional `body`, `url`, `actions` with an `id`, `label` and optional `url`, and any JSON `data` the application wants to show, such as an author, a reference number or an icon name. The item also keeps the event ID, type, locale, group key and creation time. Render text in the recipient's locale. The content stays as it was rendered when the event arrived.

## States

An item records each personal state with the time it happened. Retries keep the first time.

| State | Method | Meaning |
| --- | --- | --- |
| Seen | `markSeen(ids)` | The person saw the item, for example in an opened list, a menu or the page a notification linked to. |
| Read | `markRead(ids)` | The person opened or explicitly read the item. Also marks it as seen. |
| Resolved | `resolve(ids)` | The matter is done. |
| Dismissed | `dismiss(ids)` | Hides the item from the person's inbox, counts and groups. Its read and seen times stay as they were. |
| Restored | `restore(ids)` | Shows a dismissed item again. |
| Retired | `retire({ eventIds, groupKeys, users })` | Removes items whose source is gone, for example a closed task. See below. |

Each of these except restoring is also a signal of the same name: `seen`, `read`, `resolved`, `dismissed` and `retired`. Whether a signal stops the item's queued deliveries is decided per channel, see [Choose what stops a delivery](#choose-what-stops-a-delivery).

`InboxItem` exposes `seenAt`, `readAt`, `resolvedAt` and `dismissedAt`. A method accepts only IDs of the person's own items and ignores others. Deduplicate repeated signals freely.

## List and count

`inbox(userId).list(options)` returns the newest items first, with a `next` cursor for `before`. The options are:

- `limit`: 1 to 100 items, 30 by default
- `unreadOnly`: only items without `readAt`
- `unseenOnly`: only items without `seenAt`
- `groupKey`: only one inbox group
- `types`: only these registered notification types; an empty list adds no filter and an unknown type is refused
- `includeDismissed`: also list dismissed items, for example in an archive or to undo a dismissal

`unreadCount()` and `unseenCount()` count visible items. Use the unseen count for a badge that clears when a menu opens and the unread count for what still needs attention. `groups(limit)` summarizes visible items by group.

## Retire items

Call `retire` on a scoped instance when the source of a notification no longer warrants attention. Name `eventIds`, `groupKeys` or both. Group keys are the keys that `inbox.groupBy` returned, for example a task ID. Without `users`, every item of those events or groups is retired, shared items included. With `users`, only the personal items of those people are retired, for example after someone lost access or unsubscribed.

Retired items no longer appear in lists, counts or groups, even with `includeDismissed`. Their queued deliveries stop on channels that list `retired`. A later event for the same group creates new, visible items. Retiring is idempotent.

The library keeps no access rules. Check the person's current access to the source before showing an item, and retire items when access ends.

## Choose what stops a delivery

Each channel of a type lists in `stopOn` the signals that stop its queued deliveries of an item. The default is `["read", "resolved", "dismissed", "retired"]`. A stopped delivery is cancelled with the signal's name as `cancelled` in `deliveries(...)`. It does not resume, even after `restore`. Deliveries that are already being sent cannot be recalled. A confirmed rejection then blocks the retry.

```ts
const assigned = defineNotification({
  id: "task-assigned",
  parse,
  inbox: { render: ({ data }) => ({ title: data.title }) },
  channels: {
    // The person opened the task from another channel: skip the email.
    mail: {
      delayMs: 5 * 60_000,
      stopOn: ["seen", "read", "task-opened", "retired"],
      render,
    },
  },
});

const outage = defineNotification({
  id: "planned-outage",
  parse,
  inbox: { render: ({ data }) => ({ title: data.title }) },
  // Always deliver, even after reading, dismissing or retiring the item.
  channels: { mail: { stopOn: [], render } },
});
```

The application decides which of its own events count as a signal. Send them with `inbox(userId).signal(name, ids)`, for example `signal("task-opened", ids)` when the person opened the task the notification is about. An application signal only stops the deliveries whose channel names it and changes no inbox state. Signal names use lowercase letters, digits and hyphens. The built-in names are reserved for their methods. Call `markSeen` or `markRead` as well if the inbox should show the item as seen or read.

`unlessRead: false` from earlier versions still works and removes `read` from the default list. Use either `stopOn` or `unlessRead` on a channel. Shared targets never receive personal signals. Only `retired` can stop them.
