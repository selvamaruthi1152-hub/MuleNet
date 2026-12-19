import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export interface Preferences {
  defaultPageSize: 25 | 50 | 100;
  edgeAmountLabels: boolean;
  defaultGraphScope: 'priority' | 'full';
  showNodeLabels: boolean;
}

const DEFAULTS: Preferences = {
  defaultPageSize: 25,
  edgeAmountLabels: true,
  defaultGraphScope: 'priority',
  showNodeLabels: true,
};

const STORAGE_KEY = 'mulenet.preferences.v1';

function load(): Preferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<Preferences>;
    return {
      defaultPageSize: [25, 50, 100].includes(Number(parsed.defaultPageSize)) ? (Number(parsed.defaultPageSize) as 25 | 50 | 100) : DEFAULTS.defaultPageSize,
      edgeAmountLabels: typeof parsed.edgeAmountLabels === 'boolean' ? parsed.edgeAmountLabels : DEFAULTS.edgeAmountLabels,
      defaultGraphScope: parsed.defaultGraphScope === 'full' ? 'full' : 'priority',
      showNodeLabels: typeof parsed.showNodeLabels === 'boolean' ? parsed.showNodeLabels : DEFAULTS.showNodeLabels,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

interface PrefValue {
  prefs: Preferences;
  setPref: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
  resetPrefs: () => void;
}

const PrefContext = createContext<PrefValue | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Preferences>(load);

  const persist = useCallback((next: Preferences) => {
    setPrefs(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable — preferences remain in memory */
    }
  }, []);

  const value = useMemo<PrefValue>(
    () => ({
      prefs,
      setPref: (key, val) => persist({ ...prefs, [key]: val }),
      resetPrefs: () => persist({ ...DEFAULTS }),
    }),
    [prefs, persist],
  );

  return <PrefContext.Provider value={value}>{children}</PrefContext.Provider>;
}

export function usePreferences(): PrefValue {
  const ctx = useContext(PrefContext);
  if (!ctx) throw new Error('usePreferences must be used inside PreferencesProvider');
  return ctx;
}

export const PREFERENCE_DEFAULTS = DEFAULTS;
