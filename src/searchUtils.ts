import PriceData from './PriceData';
import { tokenize } from '../shared/normalize';
import { matchesQuery } from '../shared/search';

export { tokenize };

export const filterBySearchQuery = (priceData: PriceData[], query: string): PriceData[] =>
  priceData.filter((it) => matchesQuery(it, query));

/** Identifies one product at one physical store, however the store or item name was typed. Null until the server has assigned both ids. */
const listingKey = (it: PriceData): string | null =>
  it.productId && it.storeId ? `${it.productId}|${it.storeId}` : null;

/**
 * The items in `pool` that are in `matches` or are another scan of the same
 * product at the same store. A newer scan may be worded differently and not
 * match the query itself, but it still replaces the older price that does.
 */
export const withSameListing = (pool: PriceData[], matches: PriceData[]): PriceData[] => {
  const ids = new Set(matches.map((it) => it.id));
  const keys = new Set(matches.map(listingKey));
  return pool.filter((it) => {
    const key = listingKey(it);
    return ids.has(it.id) || (key !== null && keys.has(key));
  });
};

/** Keeps only the most recently observed price for each product at each store. Items without server ids are left alone. */
export const newestPerListing = (items: PriceData[]): PriceData[] => {
  const newest = new Map<string, PriceData>();
  for (const item of items) {
    const key = listingKey(item) ?? `id:${item.id}`;
    const best = newest.get(key);
    if (!best || item.date >= best.date) newest.set(key, item);
  }
  return [...newest.values()];
};

/** GPS readings around one big store can differ by this much, enough to give it two server store ids. */
const SAME_STORE_METERS = 300;

const metersApart = (a: PriceData, b: PriceData): number | null => {
  if (typeof a.latitude !== 'number' || typeof a.longitude !== 'number' || typeof b.latitude !== 'number' || typeof b.longitude !== 'number') return null;
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.latitude - a.latitude) * rad) / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(((b.longitude - a.longitude) * rad) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
};

/**
 * Whether two scans with the same store name are from the same physical store.
 * A chain name alone never proves it (every city has a "Walmart Supercenter"),
 * so when location is known for only one of them they are kept apart.
 */
export const sameNamedStore = (a: PriceData, b: PriceData): boolean => {
  if (a.store !== b.store) return false;
  if (a.storeId && a.storeId === b.storeId) return true;
  const meters = metersApart(a, b);
  if (meters !== null) return meters <= SAME_STORE_METERS;
  if (a.store.includes('@')) return true; // the name includes the street address
  const located = (it: PriceData) => Boolean(it.storeId) || typeof it.latitude === 'number';
  return !located(a) && !located(b); // old scans with no location at all: the name is all there is
};
