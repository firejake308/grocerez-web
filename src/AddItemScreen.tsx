import { useCallback, useMemo, useState } from 'react';
import { ChevronLeft, Flag, ThumbsUp } from 'lucide-react';
import { GroceryItem } from './PriceData';
import PriceData from './PriceData';
import { filterBySearchQuery, newestPerListing, sameNamedStore, tokenize, withSameListing } from './searchUtils';
import { tokensMatch } from '../shared/normalize';
import type { LockedSummary } from '../shared/types';
import PriceBadges from './PriceBadges';
import type { SyncController } from './sync/useSync';
import { SignInRequiredError } from './sync/useSync';
import { formatMonthlyPrice } from './sync/membership';
import type { FlagReason, VoteState } from './sync/api';

const units = [
  'each', 'pack', 'bag', 'box', 'can', 'bottle', 'jar', 'loaf',
  'oz', 'lbs', 'g', 'kg', 'ml', 'L', 'gal'
];

const FLAG_REASONS: { value: FlagReason; label: string }[] = [
  { value: 'wrong_price', label: 'Price is wrong' },
  { value: 'expired', label: 'Sale has expired' },
  { value: 'wrong_item', label: "That's not this item" },
  { value: 'duplicate', label: 'Duplicate of another report' },
  { value: 'spam', label: 'Looks made up' },
  { value: 'other', label: 'Something else' },
];

/** Confirm/flag buttons for a community price report. Voting needs an account; own reports never show these. */
const VoteControls = ({ item, sync }: { item: PriceData; sync?: SyncController }) => {
  const [busy, setBusy] = useState(false);
  const [flagOpen, setFlagOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!sync || item.origin !== 'community' || item.userId === sync.auth?.userId) return null;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setFlagOpen(false);
    } catch (err) {
      setError(err instanceof SignInRequiredError ? 'Sign in (via the cloud button on Home) to do that.' : err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-1" onClick={(e) => e.preventDefault()}>
      <div className="flex items-center gap-3 text-xs">
        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => (item.myVote === 'confirm' ? sync.removeVote(item.id) : sync.confirmReport(item.id)))}
          className={`flex items-center gap-1 disabled:opacity-50 ${item.myVote === 'confirm' ? 'text-green-700 font-medium' : 'text-gray-500 hover:text-green-700'}`}
        >
          <ThumbsUp size={13} /> {item.confirmCount ? `Confirmed (${item.confirmCount})` : 'I saw this too'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => (item.myVote === 'flag' ? run(() => sync.removeVote(item.id)) : setFlagOpen((o) => !o))}
          className={`flex items-center gap-1 disabled:opacity-50 ${item.myVote === 'flag' ? 'text-red-700 font-medium' : 'text-gray-500 hover:text-red-700'}`}
        >
          <Flag size={13} /> {item.myVote === 'flag' ? 'Flagged' : 'Flag'}
        </button>
      </div>
      {flagOpen && (
        <div className="mt-1 flex flex-wrap gap-1">
          {FLAG_REASONS.map((r) => (
            <button
              key={r.value}
              type="button"
              disabled={busy}
              onClick={() => run(() => sync.flagReport(item.id, r.value))}
              className="text-xs border border-gray-300 rounded-full px-2 py-0.5 text-gray-600 hover:bg-gray-50 disabled:opacity-50"
            >
              {r.label}
            </button>
          ))}
        </div>
      )}
      {error && <div className="text-xs text-red-600 mt-1">{error}</div>}
    </div>
  );
};

/**
 * Section 6.3's upsell: a public-level caller sees this instead of nothing
 * for a product outside the free set -- no price, just proof there's data
 * to unlock. Server never sends the real price to a caller this can't see.
 */
const LockedResultCard = ({ item, sync }: { item: LockedSummary; sync?: SyncController }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const subscribe = async () => {
    if (!sync) return;
    setBusy(true);
    setError(null);
    try {
      window.location.href = await sync.checkoutSubscription();
    } catch (err) {
      setError(err instanceof SignInRequiredError ? 'Sign in (via the cloud button on Home) to subscribe.' : err instanceof Error ? err.message : 'Could not start checkout.');
      setBusy(false);
    }
  };

  return (
    <div className="flex items-start justify-between p-2 border rounded-md bg-gray-50">
      <div>
        <div className="font-medium text-gray-800">{item.canonicalName}</div>
        <div className="text-sm text-gray-500">
          {item.reportCount} price{item.reportCount === 1 ? '' : 's'} at {item.storeCount} store{item.storeCount === 1 ? '' : 's'} near you
          {item.newestDate ? `, newest ${item.newestDate}` : ''}
        </div>
        {error && <div className="text-xs text-red-600 mt-1">{error}</div>}
      </div>
      <button onClick={subscribe} disabled={busy} className="text-xs bg-blue-600 text-white px-2 py-1.5 rounded-md disabled:opacity-50 whitespace-nowrap">
        Subscribe · {formatMonthlyPrice(sync?.profile?.entitlement.priceCents)}
      </button>
    </div>
  );
};

const AddItemScreen = ({
  onBack,
  onSave,
  priceData,
  sync,
  onViewPriceHistory,
}: {
  onBack: VoidFunction;
  onSave: (item: GroceryItem) => void;
  priceData: PriceData[];
  sync?: SyncController;
  onViewPriceHistory?: (productId: string) => void;
}) => {
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState<number>(1);
  const [unit, setUnit] = useState<string>('each');

  const [searchResults, setSearchResults] = useState<PriceData[] | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [searchedQuery, setSearchedQuery] = useState('');
  /** Teasers from the server for what a free account can't see; null when the last search ran offline, on the local cache. */
  const [serverLocked, setServerLocked] = useState<LockedSummary[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const parsePrice = (p: string) => {
    if (!p) return Infinity;
    const cleaned = p.replace(/[^0-9.]/g, '');
    const n = parseFloat(cleaned);
    return Number.isFinite(n) ? n : Infinity;
  };

  const formatRelativeDate = (dateStr: string) => {
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) return dateStr;
    const today = new Date();
    const msPerDay = 24 * 60 * 60 * 1000;
    const days = Math.floor((Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) -
      Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())) / msPerDay);
    if (days <= 0) return 'today';
    if (days === 1) return '1 day ago';
    return `${days} days ago`;
  };

  const jaccard = (a: Set<string>, b: Set<string>) => {
    if (a.size === 0 && b.size === 0) return 1;
    let intersection = 0;
    a.forEach(t => { if (b.has(t)) intersection++; });
    return intersection / (a.size + b.size - intersection);
  };

  const itemKey = (it: PriceData) => tokenize(`${it.brand} ${it.itemName}`);

  const sameBrand = (a: PriceData, b: PriceData) => {
    const ba = a.brand.trim().toLowerCase();
    const bb = b.brand.trim().toLowerCase();
    return !ba || !bb || ba === bb;
  };

  /** The server's product id decides when both have one; similar names alone would let an 18-count carton replace a dozen. */
  const sameItem = (a: PriceData, b: PriceData, bKey: Set<string>) => {
    if (a.productId && b.productId) return a.productId === b.productId;
    const sizesDiffer = a.quantity_units === b.quantity_units && a.quantity !== b.quantity;
    return !sizesDiffer && sameBrand(a, b) && jaccard(itemKey(a), bKey) >= 0.5;
  };

  const deduplicateByRecency = (items: PriceData[]): PriceData[] => {
    const groups: PriceData[][] = [];
    for (const item of items) {
      const key = itemKey(item);
      const group = groups.find(g =>
        sameNamedStore(g[0], item) &&
        sameItem(g[0], item, key)
      );
      if (group) group.push(item);
      else groups.push([item]);
    }
    const newestByName = groups.map(g =>
      g.reduce((best, cur) => (cur.date >= best.date ? cur : best))
    );
    // The same store can be written several ways ("Walmart", "Walmart Supercenter @ 9410 Webb Chapel Road"),
    // so collapse by the server's ids too; otherwise an old price survives under the other spelling.
    return newestPerListing(newestByName);
  };

  const showResults = (items: PriceData[], query: string, locked: LockedSummary[] | null) => {
    const deduped = deduplicateByRecency(items);
    deduped.sort((a, b) => parsePrice(a.price) - parsePrice(b.price));
    setSelectedIndex(deduped.length ? 0 : null);
    setSearchResults(deduped);
    setServerLocked(locked);
    setSearchedQuery(query);
  };

  /** Searches the cache on this device: the user's own prices plus whatever community prices were synced. Works offline. */
  const searchLocally = (query: string) => {
    const pool = priceData ?? [];
    showResults(withSameListing(pool, filterBySearchQuery(pool, query)), query, null);
  };

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const query = name;
    if (!query.trim() || searching) return;
    setSearchError(null);

    // Online, the server searches every community report; offline (or if it can't be reached) fall back to the cache.
    if (!sync || !navigator.onLine) {
      searchLocally(query);
      return;
    }
    setSearching(true);
    try {
      const remote = await sync.search(query);
      // The user's own prices (including ones not pushed yet) come from the device; the server's copy of them is dropped.
      const ownPool = (priceData ?? []).filter((it) => it.origin !== 'community');
      const own = withSameListing(ownPool, [...filterBySearchQuery(ownPool, query), ...remote.items]);
      const ownIds = new Set(own.map((it) => it.id));
      showResults([...own, ...remote.items.filter((it) => !ownIds.has(it.id))], query, remote.locked);
    } catch {
      setSearchError('Could not reach the server, so these results come from this device only.');
      searchLocally(query);
    } finally {
      setSearching(false);
    }
  };

  const lockedResults = useMemo(() => {
    if (searchResults === null) return [];
    const queryTokens = Array.from(tokenize(searchedQuery.trim().toLowerCase()));
    if (queryTokens.length === 0) return [];
    // Server teasers are already filtered to this search; offline they come from the last sync's cache, filtered here.
    if (serverLocked) return serverLocked;
    const lockedPool = sync ? (sync.community.length > 0 ? sync.locked : sync.discoverLocked) : [];
    return lockedPool.filter((item) => {
      const nameTokens = Array.from(tokenize(item.canonicalName.toLowerCase()));
      return queryTokens.every((qt) => nameTokens.some((nt) => tokensMatch(qt, nt)));
    });
  }, [searchResults, searchedQuery, serverLocked, sync]);

  /** Votes on results that only exist in this screen's snapshot (server results) have to be patched into it. */
  const patchResultVote = useCallback((reportId: string, state: VoteState) => {
    setSearchResults((current) => current && current.map((r) => (r.id === reportId
      ? { ...r, status: state.status, reviewReason: state.reviewReason, confirmCount: state.confirmCount, myVote: state.myVote }
      : r)));
  }, []);
  const voteSync = useMemo<SyncController | undefined>(() => sync && {
    ...sync,
    confirmReport: async (id) => { const s = await sync.confirmReport(id); patchResultVote(id, s); return s; },
    flagReport: async (id, reason, note) => { const s = await sync.flagReport(id, reason, note); patchResultVote(id, s); return s; },
    removeVote: async (id) => { const s = await sync.removeVote(id); patchResultVote(id, s); return s; },
  }, [sync, patchResultVote]);

  // searchResults is a snapshot taken at search time; re-derive the volatile fields
  // (vote counts, myVote, status) from the latest priceData so confirm/flag reflect instantly.
  const liveResults = useMemo(() => {
    if (!searchResults) return null;
    const byId = new Map(priceData.map((it) => [it.id, it]));
    return searchResults.map((r) => byId.get(r.id) ?? r);
  }, [searchResults, priceData]);

  const handleAddSelected = () => {
    if (!liveResults || selectedIndex === null) return;
    const chosen = liveResults[selectedIndex];
    const newItem: GroceryItem = {
      id: (crypto && typeof crypto.randomUUID === 'function') ? crypto.randomUUID() : String(Date.now()),
      name: chosen.itemName || name.trim(),
      quantity: Number(quantity) || 1,
      unit: unit || 'each',
      checked: false
    };
    onSave(newItem);
  };

  return (
    <div className="flex flex-col h-dvh bg-gray-50">
      <header className="bg-white p-3 shadow-sm flex items-center">
        <button onClick={onBack} className="p-2 text-gray-700 hover:bg-gray-100 rounded-md">
          <ChevronLeft />
        </button>
        <h1 className="text-lg font-semibold ml-2">Add Item</h1>
      </header>

      <main className="flex-1 p-4 overflow-y-auto">
        <form onSubmit={(e) => { e.preventDefault(); handleSearch(); }} className="space-y-4 bg-white rounded-lg shadow-md p-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Item name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} className="w-full border border-gray-200 rounded-md p-2 bg-white text-gray-900" placeholder="e.g., Bananas" />
          </div>

          <div className="flex space-x-2">
            <div className="flex-1">
              <label className="block text-sm font-medium text-gray-700 mb-1">Quantity</label>
              <input type="number" min={1} value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} className="w-full border border-gray-200 rounded-md p-2 bg-white text-gray-900" />
            </div>

            <div className="w-36">
              <label className="block text-sm font-medium text-gray-700 mb-1">Unit</label>
              <select value={unit} onChange={(e) => setUnit(e.target.value)} className="w-full border border-gray-200 rounded-md p-2 bg-white text-gray-900">
                {units.map(u => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
          </div>

          <div className="pt-2">
            <button type="button" onClick={() => handleSearch()} disabled={!name.trim() || searching} className="w-full bg-blue-500 text-white p-3 rounded-md disabled:opacity-50">
              {searching ? 'Searching…' : 'Search'}
            </button>
          </div>
        </form>

        {searchError && <div className="mt-3 text-sm text-amber-700">{searchError}</div>}

        {/* Search results */}
        {liveResults && (
          <div className="mt-4 bg-white p-2 rounded-md shadow-sm">
            {liveResults.length === 0 && lockedResults.length === 0 ? (
              <div className="p-4 text-gray-500">No matches found</div>
            ) : liveResults.length === 0 ? (
              <div className="space-y-2">
                {lockedResults.map((item) => <LockedResultCard key={item.productId} item={item} sync={sync} />)}
              </div>
            ) : (
              <div className="space-y-2">
                {liveResults.map((r, idx) => (
                  <label key={idx} className="flex items-start justify-between p-2 border rounded-md">
                    <div className="flex items-start space-x-3">
                      <input type="radio" name="match" checked={selectedIndex === idx} onChange={() => setSelectedIndex(idx)} className="mt-1" />
                      <div>
                        <div className="font-medium text-gray-800 flex items-center gap-2">
                          {r.itemName}
                          {r.origin === 'community' && (
                            <span className="text-[10px] uppercase tracking-wide bg-blue-100 text-blue-800 px-1.5 py-0.5 rounded-full">
                              Community{r.authorTier && r.authorTier !== 'new' ? ` · ${r.authorTier}` : ''}
                            </span>
                          )}
                        </div>
                        <div className="text-sm text-gray-500">{r.brand} • {r.store}</div>
                        {(r.quantity || r.quantity_units) && (
                          <div className="text-xs text-gray-500">{r.quantity} {r.quantity_units}</div>
                        )}
                        {r.date && <div className="text-xs text-gray-400">Updated {formatRelativeDate(r.date)}</div>}
                        <PriceBadges item={r} />
                        <VoteControls item={r} sync={voteSync} />
                        {r.productId && onViewPriceHistory && (
                          <button
                            type="button"
                            onClick={(e) => { e.preventDefault(); onViewPriceHistory(r.productId!); }}
                            className="text-xs text-blue-600 hover:underline mt-1"
                          >
                            View price history
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="text-sm font-semibold text-gray-800">{r.price.startsWith('$') ? r.price : `$${r.price}`}</div>
                  </label>
                ))}
                <div className="pt-3">
                  <button onClick={handleAddSelected} disabled={selectedIndex === null} className="w-full bg-green-500 text-white p-3 rounded-md disabled:opacity-50">Add to List</button>
                </div>
                {lockedResults.map((item) => <LockedResultCard key={item.productId} item={item} sync={sync} />)}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
};

export default AddItemScreen;
