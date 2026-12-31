import { describe, it, expect } from 'vitest';
import type PriceData from './PriceData';
import { comparisonBasis, filterBySize, perItemPrice, sizesDiffer, sortResults, unitOptions, unitPrice } from './unitPrice';

const item = (id: string, price: string, quantity: number, quantity_units: string): PriceData => ({
  id, price, quantity, quantity_units, store: 'Kroger', date: '2026-12-01', priceImage: null, productImage: null,
  itemName: 'Eggs', brand: '', tags: [], updatedAt: '2026-12-01T00:00:00.000Z',
});

const twelve = item('12', '1.79', 12, 'count');     // 14.9¢/egg
const eighteen = item('18', '2.49', 18, 'count');   // 13.8¢/egg
const dozen = item('dz', '1.47', 1, 'dozen');       // 12.25¢/egg
const noSize = item('?', '0.99', 0, '');

describe('unitPrice', () => {
  it('prices count items per each', () => {
    expect(unitPrice(eighteen)?.text).toBe('14¢/ea');
    expect(unitPrice(dozen)?.text).toBe('12¢/ea');
  });
  it('shows weight per ounce by default and per the chosen unit otherwise', () => {
    const beef = item('b', '$6.00', 2, 'lbs');
    expect(unitPrice(beef)?.text).toBe('19¢/oz');
    expect(unitPrice(beef, 'lbs')?.text).toBe('$3.00/lb');
  });
  it('treats multi-buy prices as the price of one', () => {
    expect(unitPrice(item('m', '3/$6', 12, 'oz'))?.text).toBe('17¢/oz');
  });
  it('is null when the size is unknown', () => {
    expect(unitPrice(noSize)).toBeNull();
  });
});

describe('sortResults', () => {
  it('sorts by total price', () => {
    expect(sortResults([eighteen, twelve, dozen], 'total').map((i) => i.id)).toEqual(['dz', '12', '18']);
  });
  it('sorts by unit price, with unknown sizes last', () => {
    expect(sortResults([noSize, twelve, eighteen, dozen], 'unit').map((i) => i.id)).toEqual(['dz', '18', '12', '?']);
  });
  it('sorts all-volume results per fluid ounce', () => {
    const gallon = item('gal', '4.00', 1, 'gal');       // 3.1¢/fl oz
    const half = item('half', '2.50', 64, 'fl oz');     // 3.9¢/fl oz
    expect(comparisonBasis([half, gallon])).toBe('volume');
    expect(sortResults([half, gallon], 'unit').map((i) => i.id)).toEqual(['gal', 'half']);
  });
});

describe('mixed units (protein shakes)', () => {
  const corePower = item('core', '3.99', 14, 'fluid ounce'); // 1 shake
  const rockin = item('rockin', '4.79', 1, 'bottle');        // 1 shake
  const premier = item('premier', '8.58', 4, 'count');       // 4 shakes, $2.15 each
  const shakes = [corePower, rockin, premier];

  it('compares per item when results mix amounts and counts', () => {
    expect(comparisonBasis(shakes)).toBe('item');
    expect(sortResults(shakes, 'unit').map((i) => i.id)).toEqual(['premier', 'core', 'rockin']);
  });
  it('prices a single measured package as one item', () => {
    expect(perItemPrice(corePower)?.text).toBe('$3.99/ea');
    expect(perItemPrice(rockin)?.text).toBe('$4.79/bottle');
    expect(perItemPrice(premier)?.text).toBe('$2.15/ea');
  });
  it('offers "items" in the size filter, matching bottles, counts and single measured packages', () => {
    expect(unitOptions(shakes)).toEqual(['items', 'fl oz']);
    expect(filterBySize(shakes, 1, 'items').map((i) => i.id)).toEqual(['core', 'rockin']);
    expect(filterBySize(shakes, 4, 'items').map((i) => i.id)).toEqual(['premier']);
    expect(filterBySize(shakes, 14, 'fl oz').map((i) => i.id)).toEqual(['core']);
  });
  it('treats "1 bottle" and "1 count" as the same size, and 12 vs 18 count as different', () => {
    expect(sizesDiffer(rockin, item('r2', '4.79', 1, 'count'))).toBe(false);
    expect(sizesDiffer(twelve, eighteen)).toBe(true);
    expect(sizesDiffer(corePower, rockin)).toBe(false);
    expect(sizesDiffer(corePower, item('big', '5', 32, 'fl oz'))).toBe(true);
  });
});

describe('filterBySize', () => {
  it('keeps only packages of the requested size (a dozen is 12)', () => {
    expect(filterBySize([twelve, eighteen, dozen, noSize], 12, 'each').map((i) => i.id)).toEqual(['12', 'dz']);
  });
  it('converts between weight units', () => {
    const lb = item('lb', '4', 1, 'lb');
    const oz = item('oz', '4', 16, 'oz');
    expect(filterBySize([lb, oz, twelve], 1, 'lbs').map((i) => i.id)).toEqual(['lb', 'oz']);
  });
});

describe('unitOptions', () => {
  it('lists the units the results come in, most common first, and skips unknown sizes', () => {
    const items = [
      item('a', '3', 16, 'ounces'), item('b', '5', 2, 'lbs'), item('c', '4', 24, 'oz'),
      item('d', '2', 1, 'dozen'), item('e', '6', 6, 'cans'), noSize,
    ];
    expect(unitOptions(items)).toEqual(['items', 'oz', 'lb']); // the dozen and the cans are both "items"
    expect(unitOptions([items[0], items[1]])).toEqual(['oz', 'lb']); // all weights: no "items"
  });
});
