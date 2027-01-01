/** Shareable search links: /search?q=large+eggs opens the search screen and runs the search. */
const SEARCH_PATH = '/search';

/** The query in a search link; null when the URL isn't one. */
export const searchQueryFrom = ({ pathname, search }: { pathname: string; search: string }): string | null => {
  if (pathname.replace(/\/+$/, '') !== SEARCH_PATH) return null;
  return new URLSearchParams(search).get('q')?.trim() || null;
};

export const searchPath = (query: string): string => `${SEARCH_PATH}?${new URLSearchParams({ q: query.trim() })}`;
