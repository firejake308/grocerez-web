import { useState, useEffect, useMemo } from 'react';
import HomeScreen from './HomeScreen';
import PriceScanner from './PriceScanner';
import AllPriceScans from './AllPriceScans';
import EditPriceScan from './EditPriceScan';
import PriceData, { GroceryItem } from './PriceData';
import AddItemScreen from './AddItemScreen';
import { normalizePriceData } from './normalizePriceData';
import SyncSettingsScreen from './SyncSettingsScreen';
import ProductPricesScreen from './ProductPricesScreen';
import CheckoutBanner from './CheckoutBanner';
import { useSync } from './sync/useSync';
import { syncEnabled } from './sync/config';
import { excludeOwnReports } from './excludeOwnReports';
import { track } from './analytics';
import { describeMembership } from './sync/membership';
import { searchPath, searchQueryFrom } from './searchLink';

type Screen = 'home' | 'scanner' | 'addItem' | 'allPrices' | 'edit' | 'sync' | 'productPrices';

/** `?open=account` opens the account screen on load (the scanner's Subscribe link for signed-out users opens it in a new tab). */
export const ACCOUNT_LINK = '/?open=account';
const openedAccount = () => new URLSearchParams(window.location.search).get('open') === 'account';

const push = (screen: Screen, state?: Record<string, unknown>, url?: string) => {
  window.history.pushState({ screen, ...state }, '', url);
};

const App = () => {
  const stripImagesFromPriceData = (data: PriceData[]): Omit<PriceData, 'priceImage' | 'productImage'>[] => {
    return data.map(({ priceImage: _, productImage: __, ...rest }) => rest);
  };

  const [currentScreen, setCurrentScreen] = useState<Screen>(() => {
    if (searchQueryFrom(window.location)) return 'addItem';
    return syncEnabled() && openedAccount() ? 'sync' : 'home';
  });
  const [priceData, setPriceData] = useState<PriceData[]>(() => {
    const savedData = localStorage.getItem('priceData');
    if (!savedData) {
      return [];
    }

    try {
      const parsedData = JSON.parse(savedData);
      return Array.isArray(parsedData) ? parsedData.map(normalizePriceData) : [];
    } catch (error) {
      console.error('Failed to parse saved price data:', error);
      return [];
    }
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [viewingProductId, setViewingProductId] = useState<string | null>(null);
  const sync = useSync(priceData, setPriceData);
  // Tombstones (deleted-but-not-yet-pushed) stay in priceData until the delete syncs; never show them.
  const mine = useMemo(() => priceData.filter((item) => !item.deletedAt), [priceData]);
  // Our own uploads come back from the server as community reports with the same id; show the local copy only.
  const communityPrices = useMemo(
    () => excludeOwnReports(sync.community.length > 0 ? sync.community : sync.discover, priceData),
    [priceData, sync.community, sync.discover],
  );
  // The home "Prices People Are Sharing" card isn't merged with our own scans, so there is nothing to de-duplicate:
  // when there is no located community pull, show the location-free discover sample as-is, including our own reports.
  // Otherwise a lone/main uploader in a region would see an empty (hidden) card.
  const discoverCardItems = sync.community.length > 0 ? communityPrices : sync.discover;
  const searchable = useMemo(() => [...mine, ...communityPrices], [mine, communityPrices]);
  const [groceryItems, setGroceryItems] = useState<GroceryItem[]>(() => {
    const saved = localStorage.getItem('groceryItems');
    return saved ? JSON.parse(saved) : [];
  });

  // Seed the initial history entry so there's always something to pop back to
  useEffect(() => {
    const linkedQuery = searchQueryFrom(window.location);
    // A reload keeps the history entries, so home is already underneath the search: leave them alone.
    const reloadedSearch = linkedQuery !== null && window.history.state?.screen === 'addItem';
    if (!reloadedSearch) window.history.replaceState({ screen: 'home' }, '', linkedQuery ? '/' : '');
    if (linkedQuery && !reloadedSearch) {
      // Opened from a shared link: put home underneath so Back works.
      push('addItem', undefined, searchPath(linkedQuery));
    } else if (openedAccount()) {
      // Drop the parameter, and leave home underneath so Back works.
      const url = new URL(window.location.href);
      url.searchParams.delete('open');
      window.history.replaceState({ screen: 'home' }, '', url);
      if (syncEnabled()) push('sync');
    }

    const onPopState = (e: PopStateEvent) => {
      const screen: Screen = e.state?.screen ?? 'home';
      setCurrentScreen(screen);
      if (screen === 'edit') {
        setEditingId(typeof e.state?.editingId === 'string' ? e.state.editingId : null);
      }
      if (screen === 'productPrices') {
        setViewingProductId(typeof e.state?.productId === 'string' ? e.state.productId : null);
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const dataWithoutImages = stripImagesFromPriceData(priceData);
    localStorage.setItem('priceData', JSON.stringify(dataWithoutImages));
  }, [priceData]);

  useEffect(() => {
    localStorage.setItem('groceryItems', JSON.stringify(groceryItems));
  }, [groceryItems]);

  const navigateTo = (screen: Screen, state?: Record<string, unknown>) => {
    push(screen, state);
    setCurrentScreen(screen);
  };

  const handleSavePriceData = (data: PriceData) => {
    const normalizedData = normalizePriceData(data);
    setPriceData((currentPriceData) => [...currentPriceData, normalizedData]);
    track('report_saved', { sale: Boolean(normalizedData.isSale), signedIn: Boolean(sync.auth) });
    console.log("Price data saved:", normalizedData);
    // Scanner only ever pushes one history entry, so a single back returns to home
    window.history.back();
  };

  const handleEditPriceData = (id: string) => {
    setEditingId(id);
    navigateTo('edit', { editingId: id });
  };

  const handleSaveEdit = (updatedItem: PriceData) => {
    const saved = normalizePriceData({ ...updatedItem, updatedAt: new Date().toISOString() });
    setPriceData((current) => current.map((item) => (item.id === saved.id ? saved : item)));
    // Go back to allPrices without adding a new entry
    window.history.back();
  };

  const handleDeletePriceData = (id: string) => {
    const now = new Date().toISOString();
    setPriceData((current) =>
      current.flatMap((item) => {
        if (item.id !== id) return [item];
        // A report the server already has becomes a tombstone until the delete is pushed.
        if (syncEnabled() && item.syncedAt) return [{ ...item, deletedAt: now, updatedAt: now }];
        return [];
      }),
    );
  };

  const handleAddGroceryItem = (item: GroceryItem) => {
    setGroceryItems([...groceryItems, item]);
    window.history.back();
  };

  const handleToggleGroceryItem = (id: string) => {
    setGroceryItems(groceryItems.map(it => it.id === id ? { ...it, checked: !it.checked } : it));
  };

  const handleDeleteGroceryItem = (id: string) => {
    setGroceryItems(groceryItems.filter(it => it.id !== id));
  };

  const handleExportData = () => {
    const exportPayload = {
      exportedAt: new Date().toISOString(),
      priceData: stripImagesFromPriceData(mine),
      groceryItems,
    };
    const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `grocerez-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleImportData = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result as string);
        // Backups made before sync have no ids and always append; backups
        // with ids skip reports this device already has.
        const knownIds = new Set(priceData.map((item) => item.id));
        const importedPriceData: PriceData[] = Array.isArray(parsed.priceData)
          ? parsed.priceData.map(normalizePriceData).filter((item: PriceData) => !knownIds.has(item.id))
          : [];

        const existingIds = new Set(groceryItems.map((item) => item.id));
        const importedGroceryItems: GroceryItem[] = Array.isArray(parsed.groceryItems)
          ? parsed.groceryItems.map((item: GroceryItem) => {
              if (!existingIds.has(item.id)) {
                existingIds.add(item.id);
                return item;
              }
              const newId = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
                ? crypto.randomUUID()
                : `${item.id}-${Date.now()}`;
              existingIds.add(newId);
              return { ...item, id: newId };
            })
          : [];

        setPriceData((current) => [...current, ...importedPriceData]);
        setGroceryItems((current) => [...current, ...importedGroceryItems]);
        alert(`Imported ${importedPriceData.length} price scan(s) and ${importedGroceryItems.length} grocery item(s).`);
      } catch (error) {
        console.error('Failed to import data:', error);
        alert('That file could not be read as a GrocerEZ backup.');
      }
    };
    reader.readAsText(file);
  };

  // Signed in: straight to checkout, unless there's nothing to sell (a subscriber, or billing not set up).
  // Signed out: checkout needs an account, so the button opens the account screen instead.
  const entitlement = sync.enabled && sync.auth ? sync.profile?.entitlement : undefined;
  const scannerSubscribe = !sync.enabled
    ? undefined
    : !sync.auth
      ? { signInHref: ACCOUNT_LINK }
      : entitlement && describeMembership(entitlement).canSubscribe
        ? { onCheckout: sync.checkoutSubscription }
        : undefined;

  const editingItem = editingId ? priceData.find((item) => item.id === editingId) : undefined;

  return (
    <div className="h-dvh">
      <CheckoutBanner notice={sync.checkoutNotice} onDismiss={sync.dismissCheckoutNotice} />
      {currentScreen === 'home' && (
        <HomeScreen
          onScan={() => { track('scan_started'); navigateTo('scanner'); }}
          priceData={mine}
          onShowAllPrices={() => navigateTo('allPrices')}
          groceryItems={groceryItems}
          discoverItems={discoverCardItems}
          discoverLocked={sync.community.length > 0 ? sync.locked : sync.discoverLocked}
          homeArea={sync.homeArea}
          onSearchHomeArea={sync.enabled ? sync.searchHomeArea : undefined}
          onChooseHomeArea={sync.enabled ? sync.chooseHomeArea : undefined}
          onAddItem={() => navigateTo('addItem')}
          onToggleItem={handleToggleGroceryItem}
          onDeleteItem={handleDeleteGroceryItem}
          onExportData={handleExportData}
          onImportData={handleImportData}
          syncEnabled={sync.enabled}
          syncSignedIn={Boolean(sync.auth)}
          onOpenSync={() => navigateTo('sync')}
        />
      )}

      {currentScreen === 'addItem' && (
        <AddItemScreen
          onBack={() => window.history.back()}
          onSave={handleAddGroceryItem}
          initialQuery={searchQueryFrom(window.location) ?? undefined}
          onSearch={(query) => window.history.replaceState(window.history.state, '', searchPath(query))}
          priceData={searchable}
          sync={sync.enabled ? sync : undefined}
          onViewPriceHistory={sync.enabled ? (productId) => { setViewingProductId(productId); navigateTo('productPrices', { productId }); } : undefined}
        />
      )}

      {currentScreen === 'scanner' && (
        <PriceScanner
          onBack={() => window.history.back()}
          onSave={handleSavePriceData}
          subscribe={scannerSubscribe}
        />
      )}

      {currentScreen === 'allPrices' && (
        <AllPriceScans
          priceData={mine}
          onBack={() => window.history.back()}
          onEdit={handleEditPriceData}
          onDelete={handleDeletePriceData}
        />
      )}

      {currentScreen === 'sync' && (
        <SyncSettingsScreen sync={sync} onBack={() => window.history.back()} />
      )}

      {currentScreen === 'productPrices' && viewingProductId && (
        <ProductPricesScreen productId={viewingProductId} sync={sync} onBack={() => window.history.back()} />
      )}

      {currentScreen === 'edit' && editingItem && (
        <EditPriceScan
          item={editingItem}
          onBack={() => window.history.back()}
          onSave={handleSaveEdit}
        />
      )}
    </div>
  );
};

export default App;
