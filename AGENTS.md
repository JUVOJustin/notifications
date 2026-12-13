# Contributing

Use Node.js 24 and the pinned version of pnpm. Run `pnpm install --frozen-lockfile`, `pnpm exec playwright install --with-deps chromium` and `pnpm run verify`. Validate browser changes in Chromium, Firefox and WebKit with `pnpm run test:browser:all` after installing those browsers. Run `bash scripts/test-postgres.sh` with local PostgreSQL for SQL changes. Use only disposable test clusters, fictional content, synthetic recipients and recording adapters in examples and tests. Never use live registrations, personal data or production credentials.

Keep released migrations immutable. Add new SQL in all three dialects and run `node scripts/embed-migrations.mjs`. Preserve tenant and audience isolation. A retry of database work must never repeat an external post.

Follow the [release instructions](README.md#releases). Publish only an explicitly approved archive from a verified clean commit and create the matching GitHub Release. Never publish development hooks, credentials, test artifacts or unrelated files.
