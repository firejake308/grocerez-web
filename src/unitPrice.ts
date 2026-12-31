import type PriceData from './PriceData';
import { parsePrice } from '../shared/price';
import { compareQuantities, parseQuantity, canonicalUnit, type ParsedQuantity, type UnitFamily } from '../shared/units';

export type SortMode = 'total' | 'unit';

/** How a unit price is shown: grams/ml are tiny, so weight and volume display per ounce / fluid ounce unless the user picked another unit. */
interface DisplayUnit { label: string; base: number }

const WEIGHT_DISPLAY: Record<string, DisplayUnit> = {
  ounce: { label: 'oz', base: 28.349523125 },
  pound: { label: 'lb', base: 453.59237 },
  gram: { label: '100g', base: 100 },
  kilogram: { label: 'kg', base: 1000 },
};
const VOLUME_DISPLAY: Record<string, DisplayUnit> = {
  'fluid ounce': { label: 'fl oz', base: 29.5735295625 },
  liter: { label: 'L', base: 1000 },
  milliliter: { label: '100ml', base: 100 },
  gallon: { label: 'gal', base: 3785.411784 },
};

/** Price of one item in cents, or null when the tag couldn't be read. Multi-buy deals ("3/$10") count one item. */
export const priceCents = (item: PriceData): number | null => parsePrice(item.price)?.cents ?? null;

export const itemSize = (item: PriceData): ParsedQuantity => parseQuantity(item.quantity, item.quantity_units);

export interface UnitPrice {
  family: UnitFamily;
  /** Cents per base unit (gram, milliliter, or item). */
  centsPerBase: number;
  /** e.g. "$0.12/ea", "$0.25/oz". */
  text: string;
}

const displayUnitFor = (size: ParsedQuantity, preferredUnit: string): DisplayUnit => {
  const preferred = canonicalUnit(preferredUnit) ?? '';
  if (size.family === 'weight') return WEIGHT_DISPLAY[preferred] ?? WEIGHT_DISPLAY.ounce;
  if (size.family === 'volume') return VOLUME_DISPLAY[preferred] ?? VOLUME_DISPLAY['fluid ounce'];
  return { label: size.label === 'count' ? 'ea' : size.label, base: 1 };
};

const formatUnitCents = (cents: number) =>
  cents < 100 ? `${cents < 10 ? cents.toFixed(1) : Math.round(cents)}¢` : `$${(cents / 100).toFixed(2)}`;

/** Price per egg / ounce / fluid ounce, or null when the size or price is unknown (a size of 1 count is just the item price, so it's still shown). */
export const unitPrice = (item: PriceData, preferredUnit = ''): UnitPrice | null => {
  const cents = priceCents(item);
  const size = itemSize(item);
  if (cents === null || size.baseQuantity === null || size.family === 'unknown') return null;
  const centsPerBase = cents / size.baseQuantity;
  const display = displayUnitFor(size, preferredUnit);
  return { family: size.family, centsPerBase, text: `${formatUnitCents(centsPerBase * display.base)}/${display.label}` };
};

/**
 * How many items a package holds: 12 for "12 count" or "1 dozen", 6 for "6 cans",
 * and 1 for a single weighed or measured package (a 14 fl oz bottle is one shake).
 * Null when the size is unknown.
 */
export const itemCount = (item: PriceData): number | null => {
  const size = itemSize(item);
  if (size.family === 'unknown' || size.baseQuantity === null) return null;
  return size.family === 'count' ? size.baseQuantity : 1;
};

/**
 * Whether two reports are certainly different package sizes: different item counts
 * (a 12-pack and an 18-pack), or different amounts of the same kind. "1 bottle" and
 * "1 count" are the same size; a 14 fl oz bottle and "1 bottle" can't be told apart.
 */
export const sizesDiffer = (a: PriceData, b: PriceData): boolean => {
  const sa = itemSize(a);
  const sb = itemSize(b);
  if (sa.family === 'count' && sb.family === 'count') return itemCount(a) !== itemCount(b);
  if (sa.family === 'count' || sb.family === 'count') return false;
  return compareQuantities(sa, sb) === 'different';
};

/** What unit prices are compared by: an amount when every known size is a weight (or every one a volume), otherwise per item. */
export type ComparisonBasis = 'weight' | 'volume' | 'item';

/** The most specific basis every result with a known size shares, or null when no size is known. */
export const comparisonBasis = (items: PriceData[]): ComparisonBasis | null => {
  const families = new Set(items.map((it) => itemSize(it).family).filter((f) => f !== 'unknown'));
  if (families.size === 0) return null;
  const [only] = families;
  return families.size === 1 && (only === 'weight' || only === 'volume') ? only : 'item';
};

/** Price per item, e.g. "$3.99/ea" for a single 14 fl oz shake or "$2.15/ea" for a 4-pack at $8.58. */
export const perItemPrice = (item: PriceData): UnitPrice | null => {
  const cents = priceCents(item);
  const count = itemCount(item);
  if (cents === null || count === null) return null;
  const size = itemSize(item);
  const label = size.family === 'count' && size.label !== 'count' ? size.label : 'ea';
  return { family: 'count', centsPerBase: cents / count, text: `${formatUnitCents(cents / count)}/${label}` };
};

/**
 * Orders results by total price, or by unit price on the basis the results share
 * (per ounce for all-weight results, per item when they mix bottles, counts and
 * fluid ounces). Results whose size isn't known come last.
 */
export const sortResults = (items: PriceData[], mode: SortMode): PriceData[] => {
  const total = (it: PriceData) => priceCents(it) ?? Infinity;
  if (mode === 'total') return [...items].sort((a, b) => total(a) - total(b));

  const basis = comparisonBasis(items);
  const key = (it: PriceData) => (basis === 'item' ? perItemPrice(it) : unitPrice(it))?.centsPerBase ?? Infinity;
  return items
    .map((it) => ({ it, k: key(it) }))
    .sort((a, b) => (a.k === b.k ? 0 : a.k - b.k) || total(a.it) - total(b.it))
    .map(({ it }) => it);
};

/** The size filter's unit for "a number of items", whatever the tag called them (count, each, bottle, can). */
export const ITEMS_UNIT = 'items';

/**
 * Keeps only packages the same size as what the user asked for: 12 items (12 count,
 * a dozen, 12 bottles), or an amount like 16 oz (which matches 1 lb). Unknown sizes are dropped.
 */
export const filterBySize = (items: PriceData[], quantity: number, unit: string): PriceData[] => {
  if (unit === ITEMS_UNIT) return items.filter((it) => itemCount(it) === quantity);
  const wanted = parseQuantity(quantity, unit);
  if (wanted.family === 'unknown') return items;
  return items.filter((it) => compareQuantities(wanted, itemSize(it)) === 'same');
};

/** Short labels for the size filter's unit picker. Each one parses back to the same unit. */
const SHORT_UNIT: Record<string, string> = {
  ounce: 'oz', pound: 'lb', gram: 'g', kilogram: 'kg',
  'fluid ounce': 'fl oz', milliliter: 'ml', liter: 'L', gallon: 'gal', quart: 'qt', pint: 'pt',
};

/** A result's package size as the size filter shows it ("12" + "items", "16" + "oz"), or null when its size is unknown. */
export const sizeFieldsFor = (item: PriceData): { quantity: number; unit: string } | null => {
  const size = itemSize(item);
  if (size.family === 'unknown' || size.baseQuantity === null) return null;
  if (size.family === 'count') return { quantity: size.baseQuantity, unit: ITEMS_UNIT };
  const unit = canonicalUnit(item.quantity_units);
  return unit ? { quantity: item.quantity, unit: SHORT_UNIT[unit] ?? unit } : null;
};

/**
 * The size filter's unit options, most common first: the units the results are
 * sold in, with every count-like unit as "items". When results mix counts with
 * amounts, "items" is offered too, since a single 14 fl oz bottle is 1 item.
 */
export const unitOptions = (items: PriceData[]): string[] => {
  const counts = new Map<string, number>();
  items.forEach((it) => {
    const fields = sizeFieldsFor(it);
    if (fields) counts.set(fields.unit, (counts.get(fields.unit) ?? 0) + 1);
  });
  if (comparisonBasis(items) === 'item') {
    counts.set(ITEMS_UNIT, items.filter((it) => itemCount(it) !== null).length);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([unit]) => unit);
};
