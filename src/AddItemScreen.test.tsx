// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AddItemScreen from './AddItemScreen';
import type PriceData from './PriceData';
import type { SyncController } from './sync/useSync';

const price = (overrides: Partial<PriceData>): PriceData => ({
  id: 'x', price: '1.00', store: 'Kroger', date: '2026-10-20', priceImage: null, productImage: null, itemName: 'Bananas', brand: '',
  tags: [], quantity: 1, quantity_units: 'lb', updatedAt: '2026-10-20T00:00:00.000Z', ...overrides,
});

const fakeSync = (search: SyncController['search']): SyncController => ({
  enabled: true, auth: null, community: [], locked: [], discover: [], discoverLocked: [], search,
} as unknown as SyncController);

const setOnline = (online: boolean) => Object.defineProperty(window.navigator, 'onLine', { value: online, configurable: true });

const runSearch = async (term: string) => {
  const user = userEvent.setup();
  await user.type(screen.getByRole('textbox'), term);
  await user.click(screen.getByRole('button', { name: 'Search' }));
};

afterEach(() => {
  cleanup();
  setOnline(true);
});

describe('AddItemScreen search', () => {
  it('online: shows every server match plus the locked-products card, merged with the device\'s own prices', async () => {
    const search = vi.fn(async () => ({
      items: [
        price({ id: 'c1', itemName: 'Premium Bananas', store: 'H-E-B', price: '0.49', origin: 'community' }),
        price({ id: 'c2', itemName: 'bananas', store: 'Kroger', price: '0.55', origin: 'community' }),
        price({ id: 'mine', itemName: 'Bananas', store: 'Costco', price: '0.40', origin: 'community' }), // the server's copy of my own report
      ],
      locked: [{ productId: 'p9', canonicalName: 'Organic Bananas', storeCount: 2, reportCount: 3, newestDate: '2026-10-29' }],
      truncated: false,
    }));
    const own = price({ id: 'mine', itemName: 'Bananas', store: 'Costco', price: '0.40', origin: 'mine' });
    render(<AddItemScreen onBack={() => {}} onSave={() => {}} priceData={[own]} sync={fakeSync(search)} />);
    await runSearch('bananas');

    await waitFor(() => expect(screen.getByText('Premium Bananas')).toBeTruthy());
    expect(search).toHaveBeenCalledWith('bananas');
    expect(screen.getAllByRole('radio')).toHaveLength(3); // H-E-B, Kroger, and my own Costco report (not duplicated)
    expect(screen.getByText(/Organic Bananas/)).toBeTruthy();
  });

  it('offline: searches the local cache and never calls the server', async () => {
    setOnline(false);
    const search = vi.fn();
    const cached = price({ id: 'c1', itemName: 'Cached Bananas', origin: 'community' });
    render(<AddItemScreen onBack={() => {}} onSave={() => {}} priceData={[cached]} sync={fakeSync(search as never)} />);
    await runSearch('bananas');

    await waitFor(() => expect(screen.getByText('Cached Bananas')).toBeTruthy());
    expect(search).not.toHaveBeenCalled();
  });

  it('falls back to the local cache, and says so, when the server cannot be reached', async () => {
    const search = vi.fn(async () => { throw new Error('network'); });
    const cached = price({ id: 'c1', itemName: 'Cached Bananas', origin: 'community' });
    render(<AddItemScreen onBack={() => {}} onSave={() => {}} priceData={[cached]} sync={fakeSync(search)} />);
    await runSearch('bananas');

    await waitFor(() => expect(screen.getByText('Cached Bananas')).toBeTruthy());
    expect(screen.getByText(/Could not reach the server/)).toBeTruthy();
  });
});

describe('AddItemScreen sort and size filter', () => {
  const eggs = [
    price({ id: 'e12', itemName: 'Large Eggs 12', price: '1.79', quantity: 12, quantity_units: 'count' }),
    price({ id: 'e18', itemName: 'Large Eggs 18', price: '2.29', quantity: 18, quantity_units: 'count' }),
  ];
  const names = () => screen.getAllByText(/^Large Eggs/).map((el) => el.textContent?.trim());

  it('sorts by total or unit price and filters to the quantity asked for', async () => {
    setOnline(false);
    const user = userEvent.setup();
    render(<AddItemScreen onBack={() => {}} onSave={() => {}} priceData={eggs} />);
    await runSearch('eggs');

    await waitFor(() => expect(names()).toEqual(['Large Eggs 12', 'Large Eggs 18']));
    await user.click(screen.getByRole('button', { name: 'Unit price' }));
    expect(names()).toEqual(['Large Eggs 18', 'Large Eggs 12']);
    expect(screen.getByText('13¢/ea')).toBeTruthy();

    // The size filter starts at the cheapest package's size, unchecked.
    const qty = screen.getByRole('spinbutton', { name: 'Package size' }) as HTMLInputElement;
    expect(qty.value).toBe('12');
    const unitPicker = screen.getByRole('combobox', { name: 'Package unit' }) as HTMLSelectElement;
    expect(unitPicker.value).toBe('items');
    expect([...unitPicker.options].map((o) => o.value)).toEqual(['items']); // only units these results come in
    await user.click(screen.getByRole('checkbox'));
    expect(names()).toEqual(['Large Eggs 12']);
    expect(screen.getByText('(1 hidden)')).toBeTruthy();

    // Changing the size filters to it.
    await user.click(screen.getByRole('checkbox'));
    await user.clear(qty);
    await user.type(qty, '18');
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
    expect(names()).toEqual(['Large Eggs 18']);
  });

  it('adds the picked package\'s size to the list', async () => {
    setOnline(false);
    const onSave = vi.fn();
    render(<AddItemScreen onBack={() => {}} onSave={onSave} priceData={eggs} />);
    await runSearch('eggs');
    await waitFor(() => expect(names()).toHaveLength(2));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add to List' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: 'Large Eggs 12', quantity: 12, unit: 'count' }));
  });
});

describe('AddItemScreen mixed units', () => {
  it('compares shakes per item and shows a single bottle\'s price per fl oz and per item', async () => {
    setOnline(false);
    const user = userEvent.setup();
    const shakes = [
      price({ id: 'core', itemName: 'Shake Core', store: 'Target', price: '3.99', quantity: 14, quantity_units: 'fluid ounce' }),
      price({ id: 'rockin', itemName: 'Shake Rockin', store: 'Kroger', price: '4.79', quantity: 1, quantity_units: 'bottle' }),
      price({ id: 'premier', itemName: 'Shake Premier', store: 'HEB', price: '8.58', quantity: 4, quantity_units: 'count' }),
    ];
    render(<AddItemScreen onBack={() => {}} onSave={() => {}} priceData={shakes} />);
    await runSearch('shake');
    await waitFor(() => expect(screen.getAllByText(/^Shake /)).toHaveLength(3));

    expect(screen.getByText('29¢/fl oz')).toBeTruthy();
    expect(screen.getByText('$3.99/ea')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Unit price' }));
    expect(screen.getAllByText(/^Shake /).map((el) => el.textContent?.trim())).toEqual(['Shake Premier', 'Shake Core', 'Shake Rockin']);
  });
});
