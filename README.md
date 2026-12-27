# BeyondLedger

BeyondLedger is a self-hosted personal finance tracker. It records income, fixed and variable
expenses, savings and budgets, and turns them into a dashboard and ad-hoc analyses. All data lives
in a single SQLite database plus a folder of uploaded documents on your own server. The UI is
available in English and German.

## Features

- **Dashboard**: an overview of the selected week, month or year. It shows income, expenses, the
  amount saved and the savings rate compared with a baseline of previous periods, plus a cash-flow
  chart, variable spending by item category, fixed costs by contract category, budget status,
  upcoming fixed expenses and income, and warranties that are about to expire.
- **Income**: fixed (recurring) and variable (one-off) income with sources, categories, frequencies
  and tags, shown in searchable and filterable tables and charts.
- **Expenses**
  - *Fixed*: contracts with supplier, category, frequency, start and end date and notice period. A
    contract that is really a savings plan can be converted into a saving.
  - *Variable*: bills with line items (quantity, unit price, item category, optional warranty in
    months).
- **Savings**: savings pots fed by recurring savings plans or by one-off deposits and withdrawals.
  Each pot can have a goal and a starting balance, and pots can be closed and reopened. The
  surplus page shows income minus expenses minus savings for each month, takes an optional starting
  balance per account, and lets you move surplus into a pot.
- **Budgets**: targets per month, quarter or year, for one month every year, for a custom date range,
  or open-ended. You choose what counts toward a budget by including or excluding item categories,
  contract categories, suppliers, supplier categories and tags. A budget's target can be overridden
  for a single period. A catch-all budget counts every expense that no other budget claims, and can
  use what is left of the period's income as its target.
- **Insights**: ad-hoc analysis across expenses, income and savings. You set filters and a time
  window and choose whether values are taken per line item, day, week, month or year. The page shows
  KPIs, a time chart, a breakdown donut, a box plot, a distribution curve and an entry table. Views
  can be saved and the table can be exported as CSV.
- **Accounts and tags**: every entry belongs to an account (for example a personal or a joint bank
  account). An account switcher filters the whole app to one account or to all of them. Tags are
  free-form colored labels that you can put on entries and line items.
- **Attachments**: you can attach documents to bills, contracts and savings, then preview them in
  the browser or download them.
- **Document scanning**: once AI is set up in *Settings → AI*, the expense pages show an **Upload**
  button. It sends PDFs or images (PNG, JPEG or WebP) through Mistral OCR and creates a bill from
  each one. Suppliers that don't exist yet are created. Line items are only mapped to item categories
  that already exist.
- **Home Assistant**: an optional MQTT bridge (*Settings → Integrations*) uses MQTT discovery to
  publish each budget as a Home Assistant device with entities for spent, target, percent used and
  over budget. This needs Home Assistant 2024.11 or newer.
- **Settings**: language, theme (light, dark or system), an app-wide start date for all calculations,
  reminder windows for the dashboard, and the chart baseline (median or mean, and how many past
  periods it covers). Further sections cover reference data (suppliers, categories, income sources, savings
  targets and frequencies), tags and accounts, AI, integrations, and backup.

Amounts are formatted as EUR.

## Tech stack

- [Next.js](https://nextjs.org) 16 (App Router, Server Components, Server Actions), React 19,
  TypeScript
- [HeroUI](https://heroui.com) v3, Tailwind CSS v4, Recharts, react-icons, next-themes
- [Prisma](https://www.prisma.io) 7 on SQLite through the `better-sqlite3` driver adapter
- [next-intl](https://next-intl.dev) for translations (`locales/en.json` and `locales/de.json`). The
  active language is stored in the database, not in the URL.
- Zod for validation
- Vercel AI SDK with the Mistral provider, used for document extraction
- MQTT.js for the Home Assistant bridge

## Getting started

### Prerequisites

- Node.js 22 and npm 11. The deploy installer uses these versions, and the lockfile is written by
  npm 11.
- `tar` on the `PATH`, which the backup and restore endpoints need.

### Install

```bash
git clone https://github.com/PSeros/BeyondLedger.git
cd BeyondLedger
npm ci
```

### Environment

Create a `.env` file in the project root. Next.js loads it automatically. The Prisma CLI
(`prisma.config.ts`) and the scripts in `scripts/` load it through `dotenv`.

```env
DATABASE_URL="file:./prisma/dev.db"
# FILE_STORAGE_DIR="/path/to/uploads"
```

| Variable           | Required | Purpose                                                                                                                                                                                                                                                   |
|--------------------|----------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `DATABASE_URL`     | yes      | SQLite database as a `file:` URL. Relative paths are resolved from the project root. The app, the Prisma CLI, the scripts and backup/restore all read it, and only SQLite is supported. `prisma/*.db` is gitignored, so the example path above stays out of git. |
| `FILE_STORAGE_DIR` | no       | Directory for uploaded documents. Defaults to `storage/uploads/` in the project root, which is gitignored.                                                                                                                                                |
| `APP_LOCALE`       | no       | Only read by `npm run db:init`: the base language, `en` (default) or `de`.                                                                                                                                                                                |

The API key for document scanning and the MQTT broker settings are not environment variables.
You enter them in the app's settings and they are stored in the database.

### Database

```bash
npx prisma generate          # generate the Prisma client into prisma/generated/ (gitignored)
npx prisma migrate deploy    # create the database and apply all migrations
npm run db:init              # set the base language and add default categories and frequencies
```

`db:init` is idempotent. It only fills tables that are still empty and never touches your entries.
To get German as the base language, with German category names, run `APP_LOCALE=de npm run db:init`.

If you want demo data instead, run `npm run db:seed` (see [Scripts](#npm-scripts)). **It deletes
existing records first.**

Run `npx prisma generate` again whenever the schema changes, for example after a pull. When you
change the schema yourself, create a migration with `npx prisma migrate dev --name <change>`.

### Run

```bash
npm run dev
```

Open <http://localhost:3000>. It redirects to the dashboard.

## npm scripts

| Script            | What it does                                                                                                                                                                                                     |
|-------------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `npm run dev`     | Start the development server.                                                                                                                                                                                    |
| `npm run build`   | Create a production build.                                                                                                                                                                                       |
| `npm run start`   | Serve the production build.                                                                                                                                                                                      |
| `npm run lint`    | Run ESLint.                                                                                                                                                                                                      |
| `npm run db:init` | First-run setup that is safe in production. It sets the base language from `APP_LOCALE` and fills empty category and frequency tables in that language.                                                         |
| `npm run db:seed` | Fill the database with about 36 months of demo bills, contracts, income, savings and budgets. **It wipes existing records first.** It only runs against a SQLite database and refuses to run when `NODE_ENV=production`. |

Prisma commands have no npm script. Run them with `npx prisma …` (`generate`, `migrate deploy`,
`migrate dev`, `studio`). The project has no test suite.

## Deployment

### Proxmox VE (LXC)

`deploy/` contains a helper script in the style of the
[community-scripts](https://github.com/community-scripts/ProxmoxVE) Proxmox VE scripts. Run it in a
shell on the Proxmox host:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/PSeros/BeyondLedger/main/deploy/ct/beyondledger.sh)"
```

The script creates an unprivileged Debian 13 container. By default it gets 2 CPU cores, 2048 MB of
RAM and a 10 GB disk. You are then asked for the base language (Deutsch or English). Inside the
container, `deploy/install/beyondledger-install.sh` does the following:

1. Installs git, build-essential, python3, Node.js 22 and npm 11.
2. Clones the repository from GitHub to `/opt/beyondledger`.
3. Writes `/opt/beyondledger/.env`, which points `DATABASE_URL` at
   `/opt/beyondledger-data/beyondledger.db` and `FILE_STORAGE_DIR` at
   `/opt/beyondledger-data/uploads`.
4. Runs `npm ci`, `npx prisma generate`, `npx prisma migrate deploy` and `npm run build`.
5. Creates and starts the systemd service `beyondledger`. The service runs `npm run start` with
   `NODE_ENV=production`, `PORT=3000` and `HOSTNAME=0.0.0.0`, and has `Restart=always`.

The host script then runs `npm run db:init` with the language you picked. The app is available at
`http://<container-ip>:3000`.

**To update**, run `update` in a shell inside the container. If it reports "No update script found",
run the install command from above inside the container once; that also repairs `update`. The update runs `git pull --ff-only`,
`npm ci`, `npx prisma generate`, `npx prisma migrate deploy` and `npm run build` while the old
version keeps serving. Then it rewrites the service unit and restarts the service.

### Other hosts

On any other host, follow the installer's steps: set the environment variables, then run
`npm ci`, `npx prisma generate`, `npx prisma migrate deploy` and `npm run build`. Run
`npm run start` under a process manager that restarts the app when it exits, because a restore ends
the process in production (see below).

### Security

BeyondLedger has no login. Anyone who can reach the app can read and change all data, download a
backup and restore over your data. Only run it on a network you trust.

## Backup and restore

Both actions are in *Settings → Backup*.

- **Download backup** (`GET /api/backup`) streams `beyondledger-backup-<timestamp>.tar.gz`. The archive
  contains `beyondledger.db`, a consistent snapshot of the database taken with SQLite's
  `VACUUM INTO`, and `uploads/` with every uploaded document.
- **Restore** (`POST /api/restore`, with the archive in the multipart field `archive`) first checks
  that the archive's database passes SQLite's integrity check and is a BeyondLedger database. It
  then replaces the live database and the uploads directory. The previous versions are renamed to
  `<name>.bak-<timestamp>` next to the originals. These copies are not removed automatically.
- Restored data only takes effect after the process restarts. With `NODE_ENV=production` the app
  exits right after the response, so systemd or your process manager starts it again. In
  development, restart `npm run dev` yourself.

You can also run both from the command line:

```bash
curl -o backup.tar.gz http://<host>:3000/api/backup
curl -F archive=@backup.tar.gz http://<host>:3000/api/restore
```

The backup includes the AI API key and the MQTT password, which are stored in the database in plain
text. Keep backup files private.

## Project structure

```
app/
  (app)/            pages: dashboard, income, expense, saving, budget, insights, settings
  api/              route handlers: table data, file downloads, insights CSV export, backup, restore
components/         shared UI components (tables, charts, toolbars, navigation)
features/<domain>/  domain modules: components/ for UI, db/ for Prisma queries and server actions
                    (budget, dashboard, expense, income, insights, integrations, ocr, saving,
                    settings, tags, workspaces)
hooks/              client-side React hooks
contexts/           global client providers (theme, toasts)
lib/                shared helpers (Prisma client, routes, file storage, backup)
i18n/request.ts     next-intl configuration; the locale is read from the database
locales/            translations (en, de)
prisma/
  schema.prisma     generator and datasource
  models/           models split by domain
  migrations/       SQL migrations
scripts/            init-db.ts (first-run setup), seed.ts (demo data)
deploy/             Proxmox VE helper script (ct/) and container installer (install/)
instrumentation.ts  starts the MQTT bridge when the server boots
storage/uploads/    default upload directory (gitignored)
```

The import alias `@/*` points to the project root.
