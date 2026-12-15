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
 * Orders results by total price, or by unit price. Unit prices only compare within
 * a family (you can't weigh ounces against eggs), so the family matching the
 * user's chosen unit -- or else the most common one -- comes first, then other
 * families, then items whose size isn't known.
 */
export const sortResults = (items: PriceData[], mode: SortMode, preferredUnit = ''): PriceData[] => {
  const total = (it: PriceData) => priceCents(it) ?? Infinity;
  if (mode === 'total') return [...items].sort((a, b) => total(a) - total(b));

  const withUnit = items.map((it) => ({ it, up: unitPrice(it) }));
  const preferredFamily = parseQuantity(1, preferredUnit).family;
  const counts = new Map<UnitFamily, number>();
  withUnit.forEach(({ up }) => up && counts.set(up.family, (counts.get(up.family) ?? 0) + 1));
  const primary = preferredFamily !== 'unknown' && counts.has(preferredFamily)
    ? preferredFamily
    : [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];

  const rank = (up: UnitPrice | null) => (!up ? 2 : up.family === primary ? 0 : 1);
  return withUnit
    .sort((a, b) => rank(a.up) - rank(b.up)
      || (a.up && b.up ? (a.up.family === b.up.family ? a.up.centsPerBase - b.up.centsPerBase : a.up.family.localeCompare(b.up.family)) : 0)
      || total(a.it) - total(b.it))
    .map(({ it }) => it);
};

/** Keeps only packages the same size as what the user asked for (e.g. 12 eggs, not 18). Unknown sizes are dropped. */
export const filterBySize = (items: PriceData[], quantity: number, unit: string): PriceData[] => {
  const wanted = parseQuantity(quantity, unit);
  if (wanted.family === 'unknown') return items;
  return items.filter((it) => compareQuantities(wanted, itemSize(it)) === 'same');
};

/** Short labels for the size filter's unit picker. Each one parses back to the same unit. */
const SHORT_UNIT: Record<string, string> = {
  ounce: 'oz', pound: 'lb', gram: 'g', kilogram: 'kg',
  'fluid ounce': 'fl oz', milliliter: 'ml', liter: 'L', gallon: 'gal', quart: 'qt', pint: 'pt',
};

/** A result's package size as the size filter shows it ("12" + "count", "16" + "oz"), or null when its size is unknown. */
export const sizeFieldsFor = (item: PriceData): { quantity: number; unit: string } | null => {
  const size = itemSize(item);
  if (size.family === 'unknown' || size.baseQuantity === null) return null;
  // Generic counts ("each", "pack", "dozen") all become a number of items.
  if (size.family === 'count') return { quantity: size.baseQuantity, unit: size.label };
  const unit = canonicalUnit(item.quantity_units);
  return unit ? { quantity: item.quantity, unit: SHORT_UNIT[unit] ?? unit } : null;
};

/** The units the results are sold in, most common first: the options of the size filter's unit picker. */
export const unitOptions = (items: PriceData[]): string[] => {
  const counts = new Map<string, number>();
  items.forEach((it) => {
    const fields = sizeFieldsFor(it);
    if (fields) counts.set(fields.unit, (counts.get(fields.unit) ?? 0) + 1);
  });
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([unit]) => unit);
};
