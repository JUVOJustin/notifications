# Personal inbox

Each personal item stores the rendered inbox content from `inbox.render`: `title`, optional `body`, `url`, `actions` with an `id`, `label` and optional `url`, and any JSON `data` the application wants to show, such as an author, a reference number or an icon name. The item also keeps the event ID, type, locale, group key and creation time. Render text in the recipient's locale. The content stays as it was rendered when the event arrived.

## States

An item records each personal state with the time it happened. Retries keep the first time.

| State | Method | Effect |
| --- | --- | --- |
| Seen | `markSeen(ids)` | The person saw the item, for example in an opened list or menu. Stops no delivery. |
| Read | `markRead(ids)` | The person opened or explicitly read the item. Also marks it as seen. Stops queued deliveries of channels with `unlessRead`. |
| Resolved | `resolve(ids)` | The matter is done. Stops every queued personal delivery of the item. |
| Dismissed | `dismiss(ids)` | Hides the item from the person's inbox, counts and groups. Its read and seen times stay as they were. Stops every queued personal delivery of the item. |
| Restored | `restore(ids)` | Shows a dismissed item again. Stopped deliveries stay stopped. |
| Retired | `retire({ eventIds, groupKeys, users })` | Removes items whose source is gone, for example a closed task. See below. |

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

Retired items no longer appear in lists, counts or groups, even with `includeDismissed`, and their queued deliveries stop. A later event for the same group creates new, visible items. Retiring is idempotent.

The library keeps no access rules. Check the person's current access to the source before showing an item, and retire items when access ends.
