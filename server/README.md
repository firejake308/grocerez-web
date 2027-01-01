# GrocerEZ sync API

Backend for shared price-report sync (`docs/server-sync-plan.md`). Fully
separate from the Netlify-hosted client: own `package.json`, own
dependencies, own deploy. The only thing it shares with the client is the
`shared/` folder one level up (pure TypeScript, no dependencies), which both
sides import by relative path.

## Status

This is the Phase 1 skeleton: project setup, the full data model as
migrations, and a health check. Auth, push/pull, and product matching are
not built yet -- see `docs/server-sync-plan.md` section 14 for what's next.

## Local development

```bash
cd server
cp .env.example .env      # defaults are fine for local dev
npm install
npm run dev                # tsx watch; migrations run automatically on start
```

The server listens on `http://localhost:8787` (`PORT` in `.env`).
`GET /healthz` and `GET /api/db-check` confirm it's up and the database is
reachable.

## Database

SQLite via `better-sqlite3` + Drizzle ORM. The schema lives in
`src/db/schema.ts`; migrations are generated from it into `drizzle/` and are
checked into git (they are the source of truth for what's been deployed,
not something to regenerate on every machine).

```bash
npm run db:generate   # after changing src/db/schema.ts, writes drizzle/000N_*.sql
npm run db:migrate     # apply pending migrations to $DATABASE_PATH directly
```

Migrations also run automatically every time the server starts
(`src/db/migrate.ts` is called from `src/index.ts`), so a normal deploy
never needs the manual step above -- it's there for CI or one-off checks.

## Tests

```bash
npm test          # vitest run, once
npm run test:watch
```

Tests use an in-memory or temp-file SQLite database per test (see
`src/db/__tests__/migrate.test.ts` and `src/__tests__/app.test.ts`), never
the `data/` directory, so they don't touch anything you're running locally.

## Docker / Compose

Build context is the **repo root**, not this directory, because the image
needs `shared/` too:

```bash
# from the repo root
docker compose -f server/docker-compose.yml build
docker compose -f server/docker-compose.yml up -d
```

`docker-compose.yml`'s `context: ..` handles this for you; if you build the
image directly with `docker build`, point it at the repo root:

```bash
docker build -f server/Dockerfile -t grocerez-server .
```

The stack is `api` + self-hosted `overpass` + `caddy` (reverse proxy and
automatic HTTPS) -- see "Deploying to a VPS" below for the full sequence.

Note: this Dockerfile has been reviewed but not build-verified from this
session -- the environment's egress proxy blocks Docker Hub's CDN by
policy. Run the build once yourself before deploying; if it fails, the
most likely culprit is the `better-sqlite3` native build needing build
tools inside the `node:20-alpine` image (it has them via `node-gyp`'s
bundled toolchain, but confirm on your machine's architecture).

## Deploying to a VPS

For a cheap VPS (DigitalOcean, Hetzner, etc.) instead of a home box --
see `docs/server-sync-plan.md` section 13.1 for the tradeoffs. No
Cloudflare Tunnel needed here: a VPS already has a public, static IP, so
Caddy handles HTTPS directly instead.

The client and API share `grocerez.app`, split by DNS record: the apex
(or `www`) points at Netlify, `api.grocerez.app` points at the droplet.
`Caddyfile` already has `api.grocerez.app` filled in.

1. **Add an A record** for `api.grocerez.app` pointing at the droplet's
   IP (`162.243.163.217`). Let's Encrypt (which Caddy uses automatically)
   cannot issue a certificate for a bare IP address, so this step isn't
   optional. The apex/`www` record pointing at Netlify is separate --
   follow Netlify's own domain instructions for that one.
2. **SSH into the droplet** and run the one-time OS setup (Docker, the
   Compose plugin, and a firewall allowing only 22/80/443):
   ```bash
   sudo ./server/deploy/setup.sh
   ```
3. **Copy this repo onto the droplet** (`git clone` if the repo is
   reachable from there, otherwise `scp`/`rsync` the working tree).
4. **Configure the server:**
   ```bash
   cd server
   cp .env.example .env
   # fill in ADMIN_TOKEN, mail, Stripe/OpenRouter keys, and set
   # CORS_ORIGINS=https://grocerez.app,http://localhost:5173
   # APP_URL=https://grocerez.app
   ```
5. **Fetch a regional Overpass extract**, clipped to keep the import
   inside a small droplet's RAM:
   ```bash
   ./deploy/fetch-overpass-extract.sh
   ```
   Defaults to a Dallas-Fort Worth bounding box; pass your own
   `minlon,minlat,maxlon,maxlat` as an argument, or see the script's
   comments for using an unclipped state extract once you've upgraded to
   a bigger droplet.
6. **Bring the stack up:**
   ```bash
   mkdir -p data
   chown 1000:1000 data       # api container runs as the non-root "node" user
   docker compose up -d --build
   ```
   First boot takes a few minutes while Overpass imports the extract and
   Caddy requests its certificate for `api.grocerez.app`. `docker compose
   logs -f` shows both.
7. **Point the client at it**: set `VITE_SYNC_API_URL=https://api.grocerez.app`
   when building/deploying the client (see the root `README.md`).

## Updating the VPS

Run everything from the `server/` folder on the VPS. The Netlify client
deploys itself when you merge to `main`; these commands are for the API
containers. There is one checkout on the VPS, so whatever branch it is on is
the code both APIs build from -- switch back to `main` when you're done
trying a branch on dev.

**Update only dev** (for example to try a branch, or after a PR changes):
```bash
git fetch && git checkout <branch> && git pull
docker compose --profile dev up -d --build --no-deps api-dev
```

**Update only production** (after merging to `main`):
```bash
git checkout main && git pull
docker compose up -d --build --no-deps api
```

**Update both** (production and dev on the same code):
```bash
git checkout main && git pull
docker compose --profile dev up -d --build
```

Good to know:

- `--build` is required to pick up new code. `up -d` alone, or `restart`, reuses
  the old image. Changing `.env` needs `up -d` (a recreate); `restart` doesn't
  re-read it.
- A plain `docker compose up -d --build` skips the `dev` profile, so `api-dev`
  keeps running its old code until you include `--profile dev`.
- Database migrations run automatically when a container starts. Back up the
  SQLite file first when a release changes the schema (see Backups).
- **Did the update change the `Caddyfile`?** (Check with
  `git diff --stat HEAD@{1} -- Caddyfile`.) Then recreate Caddy, or it keeps
  serving the old config:
  `docker compose up -d --force-recreate --no-deps caddy`.
  The Caddyfile is mounted as a single file, and `git pull`/`checkout`
  replace that file instead of editing it, so a running container still sees
  the old copy. A plain `up -d` doesn't recreate Caddy when its own settings
  are unchanged. The symptom of a new site Caddy doesn't know about is
  `ERR_SSL_PROTOCOL_ERROR` in the browser, not a 502. Confirm the container
  sees the new file with `docker compose exec caddy cat /etc/caddy/Caddyfile`.
- Check a deploy: `docker compose logs --tail 30 api` (or `api-dev`) should end
  with `grocerez-server listening`, and `curl -I https://api.grocerez.app/healthz`
  (or `dev-api.`) should return 200.
- Roll back by checking out the previous commit and running the same command;
  migrations only add things, so older code keeps working on a migrated database.

## Dev API on the VPS

For deploy previews and Stripe test mode you want a backend that is not
production, without running a second server all the time. The `api-dev`
service in `docker-compose.yml` is that: same image as `api`, but behind a
Compose profile so it only exists when you start it, with its own database,
admin token, and Stripe **test** keys. Day-to-day work needs none of this --
`npm run dev` (see Local development) runs everything on your machine.

One-time setup:

1. **DNS:** add an A record for `dev-api.grocerez.app` pointing at the droplet
   (the Caddyfile already has the block).
2. **Fill in the `DEV_*` values** in `server/.env` (see `.env.example`):
   Stripe *test-mode* key, price id (a $1.99 test price), and webhook secret;
   `DEV_NETLIFY_SITE_SLUG` (the part of your preview addresses after the `--`,
   e.g. `deploy-preview-22--<slug>.netlify.app`); and a stable
   `DEV_APP_URL`, such as a Netlify branch-deploy address, for Stripe to
   return to. Leave the production `NETLIFY_SITE_SLUG` empty so production
   never accepts previews.
   Optionally set `DEV_LOGIN_CODE` to any 6 digits (see "Signing in on previews"
   below).
3. **Data directory:** `mkdir -p data-dev && chown 1000:1000 data-dev`.
4. **Stripe (test mode):** add a webhook endpoint at
   `https://dev-api.grocerez.app/api/billing/webhook` with the four events
   listed under "Turning on subscriptions"; its secret is
   `DEV_STRIPE_WEBHOOK_SECRET`.
5. **Netlify:** scope `VITE_SYNC_API_URL` per context -- Production:
   `https://api.grocerez.app`; Deploy Previews and Branch deploys:
   `https://dev-api.grocerez.app`. Redeploy the preview afterwards, since the
   value is baked in at build time.

Signing in on previews: with `DEV_LOGIN_CODE` set, any address at
`@example.test` (for example `me@example.test`) signs in with that fixed code
and no email, so you can sign in from a phone without opening the logs. It
only applies to that reserved domain, which can never be a real mailbox; every
other address gets a real code as usual (printed in the dev logs, since dev
uses `MAIL_PROVIDER=console`). Compose passes the variable to `api-dev` only,
and the server refuses to start with it next to a live Stripe key or a real
mail provider, so it can't be switched on for production by accident. Pick a
code you don't mind sharing: it unlocks dev accounts only, never production.

Using it:

```bash
docker compose --profile dev up -d --build api-dev   # start (and rebuild after pulling new code)
docker compose logs -f api-dev                       # sign-in codes for real addresses print here
docker compose stop api-dev                          # stop; costs nothing while stopped
```

If you'd rather just leave it running, that's fine (`restart: unless-stopped`
brings it back after a reboot; idle it uses about 100 MB). Then deploy both
together with `docker compose --profile dev up -d --build`: a plain
`docker compose up -d --build` skips profile services, so `api-dev` would keep
running the old code.

While it is stopped, previews can't sign in or load community prices (the
site itself still works). Running `docker compose up -d` without the profile
never starts it, so production deploys are unaffected. To reset dev data,
stop it and delete `data-dev/`. Don't copy the production database into it:
that file holds real email addresses.

## Email (Resend)

Sign-in codes are emailed through [Resend](https://resend.com). To turn it on:

1. Create a Resend account, add and verify your sending domain (DNS records), and create an API key.
2. In the server's `.env` set:

   ```
   MAIL_PROVIDER=resend
   RESEND_API_KEY=re_...
   MAIL_FROM=GrocerEZ <noreply@your-verified-domain>
   ```

3. Restart the API. It refuses to start if `MAIL_PROVIDER=resend` has no key, or if
   `MAIL_PROVIDER` is anything other than `resend` or `console` (the default, which
   prints codes to the log for local dev).

`MAIL_FROM` must be on a domain verified in Resend, or sends fail with a 403 that is
logged with Resend's response body.

## Turning on subscriptions

Shared prices are free for the most popular items in your area and need either a
subscription ($1.99/month) or earned credits for everything else (plan section
6.3). Everything below is off until you do it: with `ENTITLEMENTS_ENFORCED=false`
(the default) every user sees every price, and checkout answers 503 until the
Stripe settings exist. Do it in Stripe's **test mode** first -- the test keys,
a test price, and a test webhook all work the same way -- and repeat the
steps with live ones once a test purchase works end to end.

1. **Create the price once.** Stripe Dashboard > Product catalog > Add product:
   "GrocerEZ shared prices", $1.99 USD, recurring, monthly. Copy its `price_...`
   id into `STRIPE_PRICE_ID`. (This id is not a secret, but the server also
   refuses to start a checkout if the id is not an active $1.99 USD monthly
   price, so a wrong id can never charge the wrong amount.)
2. **Create an API key and put it in `STRIPE_API_KEY`.** Dashboard > Developers >
   API keys > *Create restricted key*, with these permissions and nothing else:
   Customers **write**, Checkout Sessions **write**, Customer portal **write**,
   Prices **read**. A restricted key can't touch your payouts or other products
   if it ever leaks. Keep the key only in `server/.env` on the VPS (it is
   gitignored); never commit it, and never put it in the client.
3. **Add the webhook.** Developers > Webhooks > Add endpoint:
   `https://api.grocerez.app/api/billing/webhook`, listening for
   `checkout.session.completed`, `customer.subscription.created`,
   `customer.subscription.updated` and `customer.subscription.deleted`. Copy
   its signing secret (`whsec_...`) into `STRIPE_WEBHOOK_SECRET`. A test-mode
   key only receives test-mode events and a live key only live ones, so make
   the webhook in the same mode as the key.
4. **Turn on the customer portal** (Settings > Billing > Customer portal) with
   "Customers can cancel subscriptions" enabled. The app's "Manage
   subscription" button opens it.
5. **Set the rest and restart:**
   ```bash
   # in server/.env
   STRIPE_API_KEY=rk_live_...
   STRIPE_PRICE_ID=price_...
   STRIPE_WEBHOOK_SECRET=whsec_...
   APP_URL=https://grocerez.app
   ENTITLEMENTS_ENFORCED=true
   docker compose up -d
   ```
6. **Try it** with a test-mode purchase (card `4242 4242 4242 4242`) before going
   live: subscribe in the app, confirm "You're subscribed" appears after the
   redirect, open "Manage subscription", and cancel.

How access is decided:

| Level | How a user gets it | What lasts |
|---|---|---|
| subscriber | An active (or trialing, or past-due) Stripe subscription | Until the period end Stripe reports, plus a 3-day grace for a late renewal webhook. A subscription with no recorded period end grants nothing. |
| contributor | Redeeming **200 credits** for one free month | 30 days; redemptions stack |
| public | Everyone else | The free-tier products only; the rest show as locked teasers |

**How much the public tier sees** is `FREE_TIER_PRODUCT_COUNT` (default 25):
the N most-searched products in each region (ties go to the most widely
reported). A product in any region's top N is visible everywhere. A region
with fewer products than N shows all of them. To keep enforcement on while
hiding very little, set N just below how many products have recent reports,
so only the least-searched handful are locked:

```bash
sqlite3 data/grocerez.db "select count(distinct product_id) from price_reports
  where status = 'active' and created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-90 days')"
# e.g. 180 -> set FREE_TIER_PRODUCT_COUNT=170 in .env, then:
docker compose up -d --no-deps api
```

**Old products stay locked regardless of N.** Only products with a report
in the last `FREE_TIER_REPORT_WINDOW_DAYS` (default 90) can be in the free
set, so a product last scanned in the summer is locked even with N far above
the product count (the query above only counts recent products). To lock
almost nothing, raise both, e.g. `FREE_TIER_PRODUCT_COUNT=200` and
`FREE_TIER_REPORT_WINDOW_DAYS=3650`. Search popularity is still ranked over
the last 90 days either way.

Raising N or the window applies at once: every region is below the new N, so it's
recomputed on the next request. Lowering it takes up to a day (the daily
ranking snapshot), and a product that entered the set in the last 7 days stays
in it until that floor passes. Revisit N as the catalog grows; it doesn't
scale on its own. The dev API reads `DEV_FREE_TIER_PRODUCT_COUNT` instead.

Credits: each verified, non-redundant price report earns 10 credits (at most 10
such reports a day). Credits expire 90 days after they are earned. Redeeming is
manual (`POST /api/billing/redeem-credits`, the "Redeem" button) and is
refused while subscribed, so paying users don't burn credits on a month they
already have. An upheld flag revokes the credit its report earned, but never
claws back a month that was already redeemed.

Operating notes:

- Webhooks are idempotent and order-safe: Stripe's event id is recorded once, an
  event older than the newest one already applied is skipped, and a canceled
  subscription can never be reactivated by a late event. If applying an event
  fails the server answers 500 and Stripe retries it.
- Test events sent to a live key (and vice versa) are logged and ignored.
- Stripe's dashboard > Webhooks > the endpoint shows every delivery and lets you
  resend one; replays are harmless.
- To stop charging for a user by hand, cancel the subscription in Stripe; the
  `customer.subscription.deleted` event ends their access. Editing `users.plan`
  in SQLite is not a substitute -- the next webhook overwrites it.

## Analytics (Umami)

The client reports page views and a handful of funnel events to a
self-hosted [Umami](https://umami.is) at `stats.grocerez.app`: the `umami`
and `umami-db` services in `docker-compose.yml`. It sets no cookies and
stores no IP addresses, so no consent banner is needed. The client never
sends emails, search text, or coordinates (see `src/analytics.ts`).

**Memory.** Umami (about 250 MB) and its Postgres (about 60 MB) are capped
at 384 MB and 192 MB with `mem_limit`. On a 1 GB droplet that leaves
Overpass little room, so add swap first if you don't have it:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

**One-time setup:**

1. **Add an A record** for `stats.grocerez.app` pointing at the droplet,
   the same as `api.grocerez.app`.
2. **Set the two secrets** in `server/.env` (Compose refuses to start
   without them, for *every* service, including `api`):
   ```bash
   echo "UMAMI_DB_PASSWORD=$(openssl rand -hex 32)" >> .env
   echo "UMAMI_APP_SECRET=$(openssl rand -hex 32)"  >> .env
   ```
3. **Start it**, and recreate Caddy so it reads the new `stats.grocerez.app`
   site (see "Did the update change the `Caddyfile`?" under Updating the
   VPS for why a plain `up -d` isn't enough):
   ```bash
   docker compose up -d umami umami-db
   docker compose up -d --force-recreate --no-deps caddy
   docker compose logs -f caddy | grep -i stats   # wait for "certificate obtained successfully"
   ```
4. **Log in** at https://stats.grocerez.app as `admin` / `umami` and
   **change that password immediately** (Settings > Profile). Until you do,
   anyone can log in.
5. **Add the website:** Settings > Websites > Add, domain `grocerez.app`.
   Copy its Website ID.
6. **Point the client at it** with these Netlify environment variables,
   scoped to the **Production** context only, so deploy previews send
   nothing:
   ```
   VITE_UMAMI_SCRIPT_URL=https://stats.grocerez.app/script.js
   VITE_UMAMI_WEBSITE_ID=<the id from step 5>
   VITE_UMAMI_DOMAINS=grocerez.app
   ```
   Then trigger a redeploy. They're read at build time, like
   `VITE_SYNC_API_URL`.

**What gets tracked.** Page views (with referrer and any `utm_*`
parameters) come from Umami's script on its own. The app's screens share
one URL, so the rest are custom events, named in `AnalyticsEvent` in
`src/analytics.ts`:

| Event | When | Data |
|---|---|---|
| `home_area_set` | A city/ZIP is chosen on the home screen | |
| `search` | A search shows results | `results`, `locked` (counts) |
| `scan_started` | Scan Price is tapped | |
| `scan_parsed` / `scan_failed` | The AI parse of the two photos finishes | |
| `report_saved` | A scanned price is saved | `sale`, `signedIn` |
| `signin_code_requested` / `signin_completed` | Email sign-in | |
| `checkout_started` / `subscribed` | Stripe checkout started / confirmed active | |
| `launch_installed` / `app_installed` | Opened from, or added to, the home screen | |

A useful first funnel (Umami > Reports > Funnel): `scan_started` ->
`scan_parsed` -> `report_saved` -> `signin_completed`.

**Campaign links.** Tag every link you post with `utm_source`,
`utm_medium`, and `utm_campaign` (plus `utm_content` to tell flyer
locations apart), e.g.
`https://grocerez.app/?utm_source=flyer&utm_medium=print&utm_campaign=launch&utm_content=library-plano`.
Umami's UTM and Attribution reports group by them.

**Backups.** Umami's data lives in the `umami_db` volume:
`docker compose exec umami-db pg_dump -U umami umami > umami-$(date +%F).sql`.

## Backups

Once deployed, back up the SQLite file, not just the Docker volume:

```bash
sqlite3 /data/grocerez.db ".backup /data/backup/grocerez-$(date +%F).db"
```

See `docs/server-sync-plan.md` section 13.3 for the scheduled version of
this (nightly cron + `rclone` to object storage).

## Layout

```
server/
  src/
    index.ts          entry point: runs migrations, starts the HTTP server
    app.ts             Hono app factory (routes, CORS) -- takes its db as a
                        parameter so tests can use an isolated in-memory one
    env.ts             environment variable parsing, one place
    db/
      schema.ts        Drizzle table definitions (source of truth)
      client.ts        opens a SQLite file/`:memory:` and wraps it in Drizzle
      migrate.ts        applies drizzle/*.sql; also the `db:migrate` script
  drizzle/              generated SQL migrations (checked in)
  Dockerfile
  docker-compose.yml
```

Route modules (`src/routes/auth.ts`, `sync.ts`, `products.ts`, `flags.ts`,
`admin.ts`) and services (`src/services/stores.ts`, `products.ts`, `trust.ts`,
`freshness.ts`) don't exist yet -- they're added as each part of the plan in
section 14 is implemented.
