import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, Flag, Share2, ThumbsUp } from 'lucide-react';
import { GroceryItem } from './PriceData';
import PriceData from './PriceData';
import { filterBySearchQuery, newestPerListing, sameNamedStore, tokenize, withSameListing } from './searchUtils';
import { tokensMatch } from '../shared/normalize';
import type { LockedSummary } from '../shared/types';
import PriceBadges from './PriceBadges';
import { searchPath } from './searchLink';
import { track } from './analytics';
import type { SyncController } from './sync/useSync';
import { SignInRequiredError } from './sync/useSync';
import { formatMonthlyPrice } from './sync/membership';
import type { FlagReason, VoteState } from './sync/api';
import { comparisonBasis, filterBySize, perItemPrice, priceCents, sizeFieldsFor, sizesDiffer, sortResults, unitOptions, unitPrice, type SortMode } from './unitPrice';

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

/** Shares the link to a search: the system share sheet where there is one, otherwise the clipboard. */
const ShareSearch = ({ query }: { query: string }) => {
  const [status, setStatus] = useState('');
  const url = `${window.location.origin}${searchPath(query)}`;

  const share = async () => {
    setStatus('');
    try {
      if (navigator.share) {
        await navigator.share({ url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setStatus('Link copied');
    } catch (err) {
      // Closing the share sheet rejects with AbortError; that isn't a failure.
      if (err instanceof Error && err.name === 'AbortError') return;
      setStatus(`Copy this link: ${url}`);
    }
  };

  return (
    <div className="mt-3 flex flex-wrap items-center justify-end gap-2 text-sm">
      {status && <span role="status" className="text-gray-500 break-all">{status}</span>}
      <button type="button" onClick={share} className="flex items-center gap-1 text-blue-600 hover:underline">
        <Share2 size={14} /> Share search
      </button>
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
  initialQuery,
  onSearch,
}: {
  onBack: VoidFunction;
  onSave: (item: GroceryItem) => void;
  priceData: PriceData[];
  sync?: SyncController;
  onViewPriceHistory?: (productId: string) => void;
  /** From a search link: fills in the box and runs the search on opening. */
  initialQuery?: string;
  onSearch?: (query: string) => void;
}) => {
  const [name, setName] = useState(initialQuery ?? '');
  const [quantity, setQuantity] = useState<number>(1);
  const [unit, setUnit] = useState<string>('');

  const [searchResults, setSearchResults] = useState<PriceData[] | null>(null);
  /** null means "whichever result is on top", so re-sorting keeps the best deal selected until the user picks one. */
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>('total');
  const [sizeOnly, setSizeOnly] = useState(false);
  const [searchedQuery, setSearchedQuery] = useState('');
  /** Teasers from the server for what a free account can't see; null when the last search ran offline, on the local cache. */
  const [serverLocked, setServerLocked] = useState<LockedSummary[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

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
    return !sizesDiffer(a, b) && sameBrand(a, b) && jaccard(itemKey(a), bKey) >= 0.5;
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
    // Start the size filter at the cheapest known package size; the user adjusts it from there.
    const fields = [...deduped]
      .sort((a, b) => (priceCents(a) ?? Infinity) - (priceCents(b) ?? Infinity))
      .map(sizeFieldsFor)
      .find((f) => f !== null);
    if (fields) { setQuantity(fields.quantity); setUnit(fields.unit); }
    setSizeOnly(false);
    setSelectedId(null);
    setSearchResults(deduped);
    setServerLocked(locked);
    setSearchedQuery(query);
    // Counts only, never the query text.
    track('search', { results: deduped.length, locked: locked?.length ?? 0 });
  };

  /** Searches the cache on this device: the user's own prices plus whatever community prices were synced. Works offline. */
  const searchLocally = (query: string) => {
    const pool = priceData ?? [];
    showResults(withSameListing(pool, filterBySearchQuery(pool, query)), query, null);
  };

  const handleSearch = async (query = name) => {
    if (!query.trim() || searching) return;
    setSearchError(null);
    onSearch?.(query);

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

  // Once only, including under StrictMode's double-run of effects.
  const ranInitialQuery = useRef(false);
  useEffect(() => {
    if (!initialQuery || ranInitialQuery.current) return;
    ranInitialQuery.current = true;
    void handleSearch(initialQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  /** Only the units these results are sold in; with none, the size filter is hidden. */
  const sizeUnits = useMemo(() => unitOptions(liveResults ?? []), [liveResults]);

  const visibleResults = useMemo(() => {
    if (!liveResults) return null;
    const filtered = sizeOnly ? filterBySize(liveResults, quantity, unit) : liveResults;
    return sortResults(filtered, sortMode);
  }, [liveResults, sizeOnly, quantity, unit, sortMode]);

  /** Per item when the shown results mix counts, bottles and fluid ounces; per amount when they're all weights or all volumes. */
  const basis = useMemo(() => comparisonBasis(visibleResults ?? []), [visibleResults]);

  const selected = visibleResults?.find((r) => r.id === selectedId) ?? visibleResults?.[0] ?? null;

  const handleAddSelected = () => {
    if (!selected) return;
    const chosen = selected;
    const newItem: GroceryItem = {
      id: (crypto && typeof crypto.randomUUID === 'function') ? crypto.randomUUID() : String(Date.now()),
      name: chosen.itemName || name.trim(),
      // The list shows the size of the package picked, e.g. "12 count".
      quantity: chosen.quantity || 1,
      unit: chosen.quantity_units || 'each',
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

          <div className="pt-2">
            <button type="button" onClick={() => handleSearch()} disabled={!name.trim() || searching} className="w-full bg-blue-500 text-white p-3 rounded-md disabled:opacity-50">
              {searching ? 'Searching…' : 'Search'}
            </button>
          </div>
        </form>

        {searchError && <div className="mt-3 text-sm text-amber-700">{searchError}</div>}

        {liveResults && <ShareSearch key={searchedQuery} query={searchedQuery} />}

        {/* Search results */}
        {liveResults && (
          <div className="mt-4 bg-white p-2 rounded-md shadow-sm">
            {liveResults.length > 0 && (
              <div className="p-2 pb-3 space-y-2 border-b mb-2">
                <div className="flex items-center gap-2 text-sm">
                  <span className="text-gray-600">Sort by</span>
                  <div className="flex rounded-md border border-gray-300 overflow-hidden" role="group" aria-label="Sort by">
                    {([['total', 'Total price'], ['unit', 'Unit price']] as const).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={sortMode === mode}
                        onClick={() => setSortMode(mode)}
                        className={`px-3 py-1 ${sortMode === mode ? 'bg-blue-500 text-white' : 'bg-white text-gray-700'}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                {sizeUnits.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-sm text-gray-700">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={sizeOnly} onChange={(e) => setSizeOnly(e.target.checked)} />
                    Only packages of
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    aria-label="Package size"
                    value={quantity}
                    onChange={(e) => { setQuantity(Number(e.target.value)); setSizeOnly(true); }}
                    className="w-16 border border-gray-200 rounded-md px-2 py-1 bg-white text-gray-900"
                  />
                  <select
                    aria-label="Package unit"
                    value={unit}
                    onChange={(e) => { setUnit(e.target.value); setSizeOnly(true); }}
                    className="border border-gray-200 rounded-md px-2 py-1 bg-white text-gray-900"
                  >
                    {sizeUnits.map(u => <option key={u} value={u}>{u}</option>)}
                  </select>
                  {sizeOnly && visibleResults && visibleResults.length < liveResults.length && (
                    <span className="text-gray-400">({liveResults.length - visibleResults.length} hidden)</span>
                  )}
                </div>
                )}
              </div>
            )}
            {liveResults.length === 0 && lockedResults.length === 0 ? (
              <div className="p-4 text-gray-500">No matches found</div>
            ) : liveResults.length === 0 ? (
              <div className="space-y-2">
                {lockedResults.map((item) => <LockedResultCard key={item.productId} item={item} sync={sync} />)}
              </div>
            ) : (
              <div className="space-y-2">
                {visibleResults && visibleResults.length === 0 && (
                  <div className="p-4 text-gray-500">No packages of {quantity || 1} {unit} found. Uncheck the size filter to see all sizes.</div>
                )}
                {visibleResults?.map((r) => {
                  const amount = unitPrice(r, unit);
                  // Counts show their per-item price; amounts add one when results are compared per item.
                  const perItem = amount?.family === 'count' || (basis === 'item' && amount) ? perItemPrice(r) : null;
                  const shown = [amount?.family === 'count' ? null : amount, perItem].filter((p) => p !== null);
                  const emphasized = sortMode === 'unit' ? (basis === 'item' ? perItem : amount) : null;
                  return (
                  <label key={r.id} className="flex items-start justify-between p-2 border rounded-md">
                    <div className="flex items-start space-x-3">
                      <input type="radio" name="match" checked={selected?.id === r.id} onChange={() => setSelectedId(r.id)} className="mt-1" />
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
                    <div className="text-right whitespace-nowrap">
                      <div className="text-sm font-semibold text-gray-800">{r.price.startsWith('$') ? r.price : `$${r.price}`}</div>
                      {shown.map((p) => (
                        <div key={p.text} className={`text-xs ${p === emphasized ? 'text-gray-700 font-medium' : 'text-gray-500'}`}>{p.text}</div>
                      ))}
                    </div>
                  </label>
                  );
                })}
                <div className="pt-3">
                  <button onClick={handleAddSelected} disabled={!selected} className="w-full bg-green-500 text-white p-3 rounded-md disabled:opacity-50">Add to List</button>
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
