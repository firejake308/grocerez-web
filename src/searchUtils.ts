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
