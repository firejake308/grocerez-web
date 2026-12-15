import { describe, it, expect } from 'vitest';
import type PriceData from './PriceData';
import { filterBySize, sortResults, unitOptions, unitPrice } from './unitPrice';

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
  it('puts the family of the chosen unit first', () => {
    const milk = item('milk', '3.00', 1, 'gal');
    expect(sortResults([milk, twelve], 'unit', 'each').map((i) => i.id)).toEqual(['12', 'milk']);
    expect(sortResults([twelve, milk], 'unit', 'L').map((i) => i.id)).toEqual(['milk', '12']);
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
    expect(unitOptions(items)).toEqual(['oz', 'lb', 'count', 'can']);
  });
});
