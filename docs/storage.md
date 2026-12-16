# Storage and deployment

## Explicit schema updates

Use the application's existing database and apply migrations during a deployment step. Importing the library and creating a client do not run migrations.

```ts
import { checkMigrations, migrate } from "@juvojustin/notifications/migrations";
import { postgres } from "@juvojustin/notifications/postgres";

const db = postgres(pool);
const status = await checkMigrations(db);
if (status.pending.length) await migrate(db);
```

Both operations return `{ current, latest, pending }`. The read-only check rejects a changed checksum, a gap or an unexpected version in the `nt_migrations` ledger. The migration runner executes missing SQL and ledger writes in one atomic batch. Concurrent installers accept only the exact expected final ledger.

For D1 use `d1(env.DB)` from `@juvojustin/notifications/d1`. Each database operation starts on the primary, including when reads can be replicated. For local SQLite use `sqlite(connection)` from `@juvojustin/notifications/sqlite` and pass a dedicated DatabaseSync handle. PostgreSQL transactions use one pool client per batch. Do not start a second transaction on the same connection. No ORM is required.

The package ships raw, numbered SQL in `migrations/{sqlite,postgres,d1}`. Choose one deployment mechanism. Projects with their own migration ledger can apply those files in order and track them themselves. The embedded runner tracks only its own ledger. Avoid editing released migrations. Add the same numbered filename in each dialect and run `node scripts/embed-migrations.mjs` after new migrations. Use one statement per terminating semicolon, with no semicolons inside string literals.

## Upgrade from 0.2.0

Stop old dispatchers and writers, let in-flight requests finish and run `migrate(db)` before starting 0.3.0 or later. The new code reads the updated schema even when no schedule is enabled. Migration `0003_digests.sql` adds a nullable interval to existing batches and a table for personal choices. Existing queue entries retain their original delivery rules, due times and IDs. Subscription memberships, choices and inbox items remain intact. Enable [scheduled summaries](digests.md) for new events after upgrading. Keep the corresponding renderers available while scheduled batches are outstanding.

## Upgrade from 0.4.0

Run `migrate(db)` before starting 0.5.0. Migration `0004_inbox_states.sql` adds nullable seen, dismissed and retired times to inbox items and marks every read item as seen at its read time. It also stores the stopping signals of each queued delivery. Existing deliveries keep their behavior: read, resolved, dismissed and retired stop them, and read is left out where `unlessRead` was `false`. Existing items, deliveries and choices remain intact. The new [inbox states](inbox.md) need no configuration.

## Ownership

The caller creates and closes the database connections. The host application supplies trusted tenant IDs, user IDs and authorization checks, including access to shared targets. The default tenant is `default`. Run all methods on the same `forTenant(id)` scope, including scheduled dispatches. Tenant IDs are data partitions and confer no permissions.

Notification data is persisted as JSON alongside rendered inbox entries, locale, adapter keys and opaque routing IDs. Keep long-lived secrets, raw push registrations and provider access credentials in the application. Protect stored content and define data retention in the host. Adaptors can look up live credentials using the opaque ID at send time. Deliveries and events are retained until the host removes data according to its policy. Changing a template affects future sends for pending items. Keep old data schemas readable until the queue drains.

## Chat state

`createNotifications` accepts `stateNamespace` for the built-in Chat state, or an existing `chat.state`. To build an independent Chat instance, import `createChatState(db, namespace)` from `@juvojustin/notifications/chat-state`. Chat initializes the adapter. Use a distinct namespace per isolated bot. A notification tenant does not automatically partition the state or user IDs of an existing Chat bot.

The SQL adapter implements SDK locks, thread subscriptions, expiring keys, bounded lists and message queues. Run `state.cleanup(limit)` as a maintenance job to reclaim expired rows and unused stream heads. Reading live values already checks expiry. Ordinary values must be JSON serializable. The adapter does not install a timer. Chat SDK thread subscriptions are separate from personal notification settings.

## Concurrency and limits

A mutation reads a tenant revision and plans a short atomic SQL batch. A concurrent change makes a named database constraint roll back the entire batch. The operation reads a fresh snapshot and retries a bounded number of times. No network send takes place inside the batch. Keep renderers deterministic and free of side effects, as they can run more than once. Long-running authorization checks belong in the host. Dispatchers reserve a batch before invoking its adapter.

This design targets personal application notifications and modest groups. Keep fan-out within the database and runtime request limits. For a large audience, split the work into stable partitions with different event IDs. Set an appropriate `dispatchDue(limit)` and schedule for the host runtime. Use consistent clocks on every host.
