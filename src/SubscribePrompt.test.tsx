// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SubscribePrompt from './SubscribePrompt';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SubscribePrompt', () => {
  it('opens checkout in a new tab so the scan in this one keeps going', async () => {
    const tab = { opener: {}, location: { href: '' }, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    render(<SubscribePrompt priceCents={199} onCheckout={async () => 'https://checkout.stripe.com/c/pay/cs_test_1'} />);
    expect(screen.getByText(/\$1\.99\/month/)).toBeTruthy();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Subscribe' }));
    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(tab.opener).toBeNull();
    expect(tab.location.href).toBe('https://checkout.stripe.com/c/pay/cs_test_1');
  });

  it('falls back to a link when the new tab is blocked', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    render(<SubscribePrompt priceCents={199} onCheckout={async () => 'https://checkout.stripe.com/c/pay/cs_test_2'} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Subscribe' }));
    const link = screen.getByRole('link', { name: 'Open checkout' }) as HTMLAnchorElement;
    expect(link.href).toBe('https://checkout.stripe.com/c/pay/cs_test_2');
    expect(link.target).toBe('_blank');
  });

  it('closes the blank tab and explains when checkout fails', async () => {
    const tab = { opener: {}, location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    render(<SubscribePrompt priceCents={199} onCheckout={async () => { throw new Error('Checkout is not available right now.'); }} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Subscribe' }));
    expect(tab.close).toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/not available/);
    expect((screen.getByRole('button', { name: 'Subscribe' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('SubscribePrompt for signed-out users', () => {
  it('links to the account screen in a new tab instead of starting checkout', () => {
    const open = vi.spyOn(window, 'open');
    render(<SubscribePrompt priceCents={199} signInHref="/?open=account" />);
    const link = screen.getByRole('link', { name: 'Subscribe' }) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/?open=account');
    expect(link.target).toBe('_blank');
    expect(screen.getByText(/Sign in first/)).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
  });
});
