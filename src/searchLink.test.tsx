// @vitest-environment jsdom
import { StrictMode } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import { searchPath, searchQueryFrom } from './searchLink';

const renderAt = (url: string) => {
  window.history.replaceState(null, '', url);
  return render(<StrictMode><App /></StrictMode>);
};
const here = () => window.location.pathname + window.location.search;
const box = () => screen.getByRole('textbox') as HTMLInputElement;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('priceData', JSON.stringify([
    { id: 'e', price: '1.46', store: 'H-E-B', date: '2026-12-29', itemName: 'Large Eggs', brand: 'Sunups', tags: [], quantity: 12, quantity_units: 'count' },
  ]));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('search links', () => {
  it('round-trips a query through the URL', () => {
    expect(searchPath(' large eggs ')).toBe('/search?q=large+eggs');
    const url = new URL(searchPath('m&m 50% +'), 'https://grocerez.app');
    expect(searchQueryFrom(url)).toBe('m&m 50% +');
    expect(searchQueryFrom({ pathname: '/', search: '?q=eggs' })).toBeNull();
    expect(searchQueryFrom({ pathname: '/search', search: '?q=%20' })).toBeNull();
  });

  it('opening a link runs the search, and Back goes home', async () => {
    renderAt('/search?q=large+eggs');
    await waitFor(() => expect(screen.getByText('$1.46')).toBeTruthy());
    expect(box().value).toBe('large eggs');
    expect(here()).toBe('/search?q=large+eggs');

    window.history.back();
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    expect(here()).toBe('/');
  });

  it('a reload does not stack a second history entry', async () => {
    renderAt('/search?q=eggs');
    const length = window.history.length;
    cleanup();
    render(<App />);
    expect(window.history.length).toBe(length);
    await waitFor(() => expect(box().value).toBe('eggs'));
  });

  it('searching puts the query in the URL, and the share button copies that link', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    renderAt('/search?q=eggs');
    await user.clear(box());
    await user.type(box(), 'large eggs');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    expect(here()).toBe('/search?q=large+eggs');

    await user.click(screen.getByRole('button', { name: 'Share search' }));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/search?q=large+eggs`);
    expect(await screen.findByText('Link copied')).toBeTruthy();
  });
});
