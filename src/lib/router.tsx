import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

interface LocationState {
  path: string;
  search: string;
}

interface RouterValue extends LocationState {
  query: URLSearchParams;
  navigate: (to: string, options?: { replace?: boolean; scroll?: boolean }) => void;
}

const RouterContext = createContext<RouterValue | null>(null);

function parseLocation(): LocationState {
  return { path: window.location.pathname.replace(/\/+$/, '') || '/', search: window.location.search };
}

export function RouterProvider({ children }: { children: ReactNode }) {
  const [loc, setLoc] = useState<LocationState>(parseLocation);

  useEffect(() => {
    const onPop = () => setLoc(parseLocation());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((to: string, options?: { replace?: boolean; scroll?: boolean }) => {
    const url = new URL(to, window.location.origin);
    const nextPath = url.pathname.replace(/\/+$/, '') || '/';
    const nextSearch = url.search;
    if (options?.replace) {
      window.history.replaceState({}, '', nextPath + nextSearch);
    } else {
      window.history.pushState({}, '', nextPath + nextSearch);
    }
    setLoc({ path: nextPath, search: nextSearch });
    if (options?.scroll !== false) window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const value = useMemo<RouterValue>(
    () => ({ ...loc, query: new URLSearchParams(loc.search), navigate }),
    [loc, navigate],
  );

  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function useRouter(): RouterValue {
  const ctx = useContext(RouterContext);
  if (!ctx) throw new Error('useRouter must be used inside RouterProvider');
  return ctx;
}
