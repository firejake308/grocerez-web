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

  describe('only the newest price per product and store', () => {
    const ids = { productId: 'eggs', storeId: 'walmart-webb-chapel', itemName: 'Large White Eggs', brand: 'Great Value' };
    const old1 = price({ ...ids, id: 'o1', store: 'Walmart', price: '1.47', date: '2026-07-20' });
    const old2 = price({ ...ids, id: 'o2', store: 'Walmart Supercenter', price: '1.47', date: '2026-08-01' });
    const recent = price({ ...ids, id: 'n', store: 'Walmart Supercenter @ 9410 Webb Chapel Road', price: '1.97', date: '2026-12-04' });

    const expectOnlyRecent = async () => {
      await waitFor(() => expect(screen.getByText('$1.97')).toBeTruthy());
      expect(screen.queryByText('$1.47')).toBeNull();
      expect(screen.getAllByRole('radio')).toHaveLength(1);
    };

    it('replaces old prices when the store name was written differently', async () => {
      setOnline(false);
      render(<AddItemScreen onBack={() => {}} onSave={() => {}} priceData={[recent, old1, old2]} sync={fakeSync(vi.fn() as never)} />);
      await runSearch('eggs');
      await expectOnlyRecent();
    });

    it('replaces an old price with a newer scan whose wording does not match the search', async () => {
      setOnline(false);
      render(<AddItemScreen onBack={() => {}} onSave={() => {}} priceData={[old1, { ...recent, itemName: 'Grade A Large White' }]} />);
      await runSearch('eggs');
      await expectOnlyRecent();
    });

    it('replaces the user\'s own old price with a newer community report', async () => {
      const search = vi.fn(async () => ({ items: [{ ...recent, origin: 'community' as const }], locked: [], truncated: false }));
      render(<AddItemScreen onBack={() => {}} onSave={() => {}} priceData={[old1, old2]} sync={fakeSync(search)} />);
      await runSearch('eggs');
      await expectOnlyRecent();
    });

    it('keeps an older price from a different store', async () => {
      setOnline(false);
      render(<AddItemScreen onBack={() => {}} onSave={() => {}} priceData={[{ ...old1, storeId: 'other' }, recent]} />);
      await runSearch('eggs');
      await waitFor(() => expect(screen.getAllByRole('radio')).toHaveLength(2));
    });

    const dallas = { latitude: 32.8627, longitude: -96.8569 };
    const sanAntonio = { latitude: 29.4241, longitude: -98.4936 };
    const sameName = { ...ids, store: 'Walmart Supercenter' };
    const older = price({ ...sameName, id: 'a', price: '1.47', date: '2026-07-20' });
    const newer = price({ ...sameName, id: 'b', price: '1.97', date: '2026-12-04' });
    const rowsFor = async (items: PriceData[]) => {
      setOnline(false);
      render(<AddItemScreen onBack={() => {}} onSave={() => {}} priceData={items} />);
      await runSearch('eggs');
      await waitFor(() => expect(screen.getByText('$1.97')).toBeTruthy());
      return screen.getAllByRole('radio').length;
    };

    it.each([
      ['store ids differ', { storeId: 'san-antonio' }, { storeId: 'dallas' }],
      ['coordinates are far apart', { storeId: undefined, ...sanAntonio }, { storeId: undefined, ...dallas }],
      ['only one has a known location', { storeId: undefined }, { storeId: 'dallas' }],
    ])('keeps same-named stores in different cities apart when %s', async (_, a, b) => {
      expect(await rowsFor([{ ...older, ...a }, { ...newer, ...b }])).toBe(2);
    });

    it('still replaces the old price when GPS drift gave one store two ids', async () => {
      expect(await rowsFor([{ ...older, storeId: 's1', ...dallas }, { ...newer, storeId: 's2', latitude: dallas.latitude + 0.001, longitude: dallas.longitude }])).toBe(1);
    });

    it.each([
      ['by product id', { productId: 'eggs-18' }, {}],
      ['by size, before the server has assigned ids', { productId: undefined, storeId: undefined }, { productId: undefined, storeId: undefined }],
    ])('does not let a newer 18-count carton hide the dozen or revive its old price (%s)', async (_, big, dozen) => {
      const at = { store: recent.store, quantity: 12, quantity_units: 'count', ...dozen };
      expect(await rowsFor([
        { ...old2, ...at },
        { ...recent, ...at },
        { ...recent, ...at, id: 'big', itemName: 'Large Eggs', price: '2.92', date: '2026-12-06', quantity: 18, ...big },
      ])).toBe(2);
      expect(screen.getByText('$2.92')).toBeTruthy();
      expect(screen.queryByText('$1.47')).toBeNull();
    });
  });
});
