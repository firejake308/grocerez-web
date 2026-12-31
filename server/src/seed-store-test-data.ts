/**
 * Dev-only: seeds a few price reports to try features against.
 *
 * For the store backfill, end to end:
 *   - eggs at a made-up named store (should be left alone)
 *   - a snack bar at a bare address with the coordinates of the Costco at
 *     8900 Tehama Ridge Parkway (should be moved to Costco by the backfill)
 *
 * For search, real egg prices with the dates they were seen:
 *   - a dozen at Walmart, $1.47 and later $1.97 (search should show only $1.97)
 *   - an 18-count at the same Walmart, seen later still (should be listed separately, not replace the dozen)
 *   - a dozen at WinCo, to compare against
 *
 * Safe to re-run: reports use fixed ids, so existing ones are skipped.
 *
 *   npm run seed-store-test
 */
import { eq } from 'drizzle-orm';
import { runMigrations } from './db/migrate.js';
import { env } from './env.js';
import { priceReports, users } from './db/schema.js';
import { refreshCurrentPrice, todayOf } from './services/freshness.js';
import { refreshProductFromReports, resolveProduct } from './services/products.js';
import { resolveStore } from './services/stores.js';

const USER_ID = 'seed-store-test-user';
const today = todayOf(new Date());

interface Seed {
  id: string;
  itemName: string;
  brand: string;
  priceCents: number;
  store: string;
  lat: number;
  lon: number;
  tags?: string[];
  quantity?: number;
  quantityUnits?: string;
  /** YYYY-MM-DD; today when omitted. */
  observedDate?: string;
}

const WALMART = { store: 'Walmart Supercenter @ 9410 Webb Chapel Road', lat: 32.8622349, lon: -96.8569436 };
const WINCO = { store: 'WinCo Foods @ 8968 Tehama Ridge Parkway', lat: 32.9032951, lon: -97.3207692 };

const SEEDS: Seed[] = [
  {
    id: 'seed-store-test-eggs',
    itemName: 'Large Eggs',
    brand: 'Cherry Farms',
    priceCents: 199,
    store: 'Cherry Lane Market @ 1234 Cherry Lane',
    lat: 32.95,
    lon: -97.25,
  },
  {
    id: 'seed-store-test-tehama',
    itemName: 'Chocolate Chip Granola Bars',
    brand: 'Nature Valley',
    priceCents: 549,
    store: '8900 Tehama Ridge Parkway',
    lat: 32.900796,
    lon: -97.320443,
  },
  {
    id: 'seed-store-test-walmart-dozen-old',
    itemName: 'Large White Eggs',
    brand: 'Great Value',
    priceCents: 147,
    ...WALMART,
    tags: ['eggs'],
    quantity: 12,
    quantityUnits: 'count',
    observedDate: '2026-08-01',
  },
  {
    id: 'seed-store-test-walmart-dozen-new',
    itemName: 'Large White Eggs',
    brand: 'Great Value',
    priceCents: 197,
    ...WALMART,
    tags: ['eggs'],
    quantity: 12,
    quantityUnits: 'count',
    observedDate: '2026-12-04',
  },
  {
    id: 'seed-store-test-walmart-18',
    itemName: 'Large Eggs',
    brand: 'Great Value',
    priceCents: 292,
    ...WALMART,
    tags: ['eggs'],
    quantity: 18,
    quantityUnits: 'count',
    observedDate: '2026-12-06',
  },
  {
    id: 'seed-store-test-winco-dozen',
    itemName: 'Large Eggs',
    brand: 'Dutch Farms',
    priceCents: 146,
    ...WINCO,
    tags: ['eggs'],
    quantity: 12,
    quantityUnits: 'count',
    observedDate: '2026-12-29',
  },
];

const { db, sqlite } = runMigrations(env.DATABASE_PATH);
try {
  if (!db.select().from(users).where(eq(users.id, USER_ID)).all()[0]) {
    db.insert(users).values({ id: USER_ID, email: 'store-test@example.invalid' }).run();
  }
  for (const seed of SEEDS) {
    if (db.select().from(priceReports).where(eq(priceReports.id, seed.id)).all()[0]) {
      console.log(`${seed.id}: already seeded`);
      continue;
    }
    const store = resolveStore(db, { rawStore: seed.store, lat: seed.lat, lon: seed.lon });
    const { itemName, brand, tags = [], quantity = null, quantityUnits = null, observedDate = today } = seed;
    const { productId } = resolveProduct(db, { itemName, brand, tags, quantity, quantityUnits }, seed.priceCents);
    db.insert(priceReports)
      .values({
        id: seed.id,
        userId: USER_ID,
        productId,
        storeId: store.id,
        itemName,
        brand,
        tags: JSON.stringify(tags),
        quantity,
        quantityUnits,
        priceCents: seed.priceCents,
        priceRaw: (seed.priceCents / 100).toFixed(2),
        observedDate,
        freshnessDate: observedDate,
        updatedAt: new Date().toISOString(),
      })
      .run();
    refreshProductFromReports(db, productId);
    refreshCurrentPrice(db, productId, store.id);
    console.log(`${seed.id}: ${seed.itemName} at "${store.name}"${store.chainKey === '' ? ' (address-only)' : ''}`);
  }
} finally {
  sqlite.close();
}
