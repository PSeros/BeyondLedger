# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

BeyondLedger is a self-hosted personal finance tracker covering fixed and variable income and expenses, savings pots, budgets, a dashboard and an insights page. The stack is Next.js 16 (App Router), React 19, HeroUI v3, Tailwind v4, Prisma 7 on SQLite (better-sqlite3 adapter), next-intl, Recharts, and the Vercel AI SDK with Mistral for document OCR. Currency is fixed to EUR. The UI language (`en`/`de`) comes from the database, not from the URL.

There is no authentication: no middleware/proxy and no login. Every page and API route, including `/api/backup` and `/api/restore`, is open to anyone who can reach the server. `README.md` is the user-facing documentation (setup, deployment, backup).

Note: the git repository root is this `next-app/` directory, not its parent.

## Commands

```bash
npm run dev       # start Next.js dev server
npm run build     # production build
npm run start     # run production build
npm run lint      # ESLint (flat config, eslint-config-next)
npm run db:seed   # fill the SQLite DB with fake demo data (scripts/seed.ts)
npm run db:init   # production-safe first run: locale + default categories/frequencies, idempotent (APP_LOCALE=en|de)
```

There is no test suite. Verify changes with `npx tsc --noEmit` and `npm run lint`.

Prisma (no npm scripts defined for these; run directly):

```bash
npx prisma generate      # regenerate client into prisma/generated/
npx prisma migrate dev   # create/apply a migration
npx prisma studio
```

- The schema is split into `prisma/schema.prisma` (generator/datasource only) and `prisma/models/*.prisma`, wired up via `prisma.config.ts` (`schema: "prisma/"`):
  - `expense`: Supplier/SupplierCategory, Contract/ContractCategory (fixed expenses), Bill/Item/ItemCategory (variable expenses).
  - `income`: Income/IncomeSource/IncomeCategory. A single Income table. Recurring frequency = "fixed" tab, the one-time frequency = "variable" tab (see `features/income/db/incomeWhere.ts`).
  - `saving`: SavingTarget (a pot, can have a goal and be closed) and Saving (a movement shaped like Income; a withdrawal is a one-off with a negative `totalAmount`; `isOpening` marks a starting balance that stays out of flow calculations).
  - `budget`: Budget/BudgetMember/BudgetOverride.
  - `insights`: InsightsView (saved views).
  - `global`: Frequency, FileAsset (attached to a Bill, Contract or Saving), Workspace (an "account"), Tag/EntryTag, and the singletons AppSettings, AiSettings and MqttSettings. API keys and MQTT credentials are stored in plaintext, on purpose.
- Import the client from `@/prisma/generated/client`. `lib/prisma.ts` exports `client`, cached on `globalThis` unconditionally: `instrumentation.ts` is a separate bundle, and without the cache the process would open a second SQLite handle.
- Environment variables:
  - `DATABASE_URL`: required, a `file:` SQLite path. `lib/prisma.ts` throws at import time without it.
  - `FILE_STORAGE_DIR`: where uploads go. Default is `storage/uploads`.
  - `APP_LOCALE`: read only by `db:init`.
- `db:seed` and `db:init` refuse non-`file:` URLs. `db:seed` also refuses `NODE_ENV=production`.
- Deploys run `prisma migrate deploy`, so every schema change needs a committed migration.

## Architecture

### Routing

Pages live under `app/(app)/` (its `layout.tsx` renders `Sidebar` + `Topbar`). `lib/routes.ts` is the single source of truth for top-level nav and active-route matching: Dashboard, Income, Expense, Saving, Budget, Insights, Settings. Route `key`s index the `nav` message namespace.

- `income` and `expense` each split into `fixed` and `variable`, toggled by `components/VFSwitch.tsx`. Each has an `[id]` detail page that exists twice: as a full page, and as an intercepted modal through the parallel `@modal` slot (`@modal/(.)[id]/page.tsx`; `default.tsx` renders nothing).
- `saving`: `/saving` lists the pots, `/saving/[id]` is one pot, `/saving/entry/[id]` is one movement, and `/saving/surplus` is the surplus ("Überschuss") view.
- `settings`: `general`, `tags`, `data`, `backup`, `ai`, `integrations` (nav in `features/settings/nav.ts`).
- `app/api/` holds the routes that can't be Server Components or actions:
  - paginated table rows: `expense/fixed/contracts`, `expense/variable/bills`, `income`, `insights/rows`
  - `insights/export`
  - file download: `files/[id]`
  - `backup` / `restore`

### Feature modules

Domain logic lives in `features/<domain>/`. Expense is further split into `fixed/`, `variable/` and `shared/`. Inside a module:

- `components/`: the module's React components.
- `db/`: server-only Prisma code. Reads are split by consumer:
  - `*TableData.ts`, `*ChartData.ts`, `*TopKData.ts`
  - `*FilterOptions.ts`, `*FormOptions.ts`
  - `*Detail.ts`
  - a shared `*Where.ts` builder, so table, chart and top-k filter identically.

  Writes are `"use server"` actions in `*Mutations.ts`.
- Pure, client-safe logic sits at the module root, e.g. `features/budget/progress.ts` and `features/budget/period.ts`. Keep these free of the Prisma client so client components and the MQTT bridge can share them. Budget usage math always goes through `budgetProgress()`.

Other modules:

- `dashboard`
- `insights`
- `tags`
- `workspaces` (accounts)
- `ocr`: Mistral document OCR that prefills the add-expense form; provider/model/key come from AiSettings.
- `integrations/mqtt`: Home Assistant bridge publishing budget state.

### List pages: filters in the URL, aggregation on the server

- Filters that affect several sections (table, chart, top-k) are URL search params. The page Server Component parses them and the domain's `*Where.ts` turns them into a Prisma `where`.
- Tables fetch paginated, server-sorted rows from their API route. Sort and cursor state stay in the component, never in the URL. `components/DataTable.tsx` supports this through `manualSorting` + `sortDescriptor`/`onSortChange`.
- Charts and top-k cards receive pre-aggregated data (grouped totals, top-N rows), not raw rows.
- Zustand is no longer used (the dependency is still in `package.json`). Don't add client stores for filter state.

### Global settings live in the DB

The `AppSettings` singleton (`features/settings/db/appSettings.ts`) holds:

- the locale;
- the active workspace: the Topbar account switcher. `null` means all accounts. Pages call `getActiveWorkspaceId()` and pass it into every query.
- analysis settings: lookback/baseline, analysis start, upcoming-payments window, warranty warning days.

### i18n

The app uses next-intl without i18n routing. `i18n/request.ts` loads `locales/<locale>.json` for the locale stored in AppSettings and defines named formats:

- numbers: `currency`, `currencyWhole`, `integer`
- dates: `long`, `short`

Add every UI string to both `locales/en.json` and `locales/de.json`. Use the named formats rather than ad-hoc `Intl` options.

### Background work

`instrumentation.ts` starts the MQTT bridge once per server process. The start is not awaited, so an unreachable broker never blocks startup. Changes to the bridge or anything it imports do not hot-reload: restart `npm run dev`.

### Files, backup, deployment

- Uploads (`FileAsset`) are stored under `FILE_STORAGE_DIR` (`lib/fileStorage.ts`) and served by `app/api/files/[id]`.
- `app/api/backup` streams a `.tar.gz` with a consistent DB snapshot (`VACUUM INTO`) and the uploads directory. `app/api/restore` reads the same fixed layout (`beyondledger.db` + `uploads/`). Shared helpers are in `lib/backup.ts`.
- `deploy/ct/beyondledger.sh` is a Proxmox VE helper-style script: it creates an LXC container and runs `deploy/install/beyondledger-install.sh`, which installs Node 22, clones the repo, runs `npm ci`, `prisma generate`, `prisma migrate deploy` and `npm run build`, and installs a systemd unit that runs `npm run start`.

### Providers

`app/layout.tsx` wraps the app in `contexts/GlobalProviders.tsx` (`next-themes` + the app-wide `ToastRegion`). `store/globalProviders.tsx` is dead code (unused, syntactically invalid JSX); do not import it.

### Path alias

`@/*` resolves to the `next-app/` root (see `tsconfig.json`).

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
