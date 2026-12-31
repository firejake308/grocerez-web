import { useState } from 'react';
import { formatMonthlyPrice } from './sync/membership';
import { track } from './analytics';

/**
 * The "Subscribe" card on the scanner's processing screen. Checkout opens in a
 * new tab: sending this tab to Stripe would throw away the scan that is still
 * being parsed. The tab is opened synchronously in the click (a window opened
 * after the await would be blocked as a pop-up), then pointed at Stripe once
 * the server returns the checkout URL. If the browser blocks it anyway, a
 * plain link to the same URL is shown instead.
 *
 * Signed-out visitors can't check out yet, so for them (`signInHref`) the
 * button is a link that opens the account screen in a new tab instead, for
 * the same reason: the scan keeps going here.
 */
type Props = { priceCents: number } & (
  | { onCheckout: () => Promise<string>; signInHref?: undefined }
  | { signInHref: string; onCheckout?: undefined }
);

const buttonClass = 'bg-green-500 hover:bg-green-600 text-white font-semibold py-2 px-6 rounded-lg transition-colors';

const SubscribePrompt = ({ priceCents, onCheckout, signInHref }: Props) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);

  const handleClick = async () => {
    if (!onCheckout) return;
    setBusy(true);
    setError(null);
    const tab = window.open('', '_blank');
    // Stripe's page has no business scripting this one.
    if (tab) tab.opener = null;
    try {
      const url = await onCheckout();
      if (tab) tab.location.href = url;
      else setFallbackUrl(url);
    } catch (err) {
      tab?.close();
      setError(err instanceof Error ? err.message : 'Could not start checkout.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-gray-800 p-6 rounded-lg max-w-sm text-center">
      <p className="text-gray-300 mb-4">
        While you wait: see every price other shoppers have shared, not just the most popular items, for {formatMonthlyPrice(priceCents)}.
      </p>
      {signInHref ? (
        <a href={signInHref} target="_blank" rel="noopener" onClick={() => track('subscribe_signin_opened')} className={`inline-block ${buttonClass}`}>
          Subscribe
        </a>
      ) : fallbackUrl ? (
        <a href={fallbackUrl} target="_blank" rel="noopener noreferrer" className={`inline-block ${buttonClass}`}>
          Open checkout
        </a>
      ) : (
        <button type="button" onClick={() => void handleClick()} disabled={busy} className={`${buttonClass} disabled:opacity-50`}>
          {busy ? 'Opening…' : 'Subscribe'}
        </button>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-red-400">{error}</p>}
      <p className="mt-3 text-xs text-gray-500">
        {signInHref ? 'Sign in first. ' : ''}Opens in a new tab, so your scan keeps going here.
      </p>
    </div>
  );
};

export default SubscribePrompt;
