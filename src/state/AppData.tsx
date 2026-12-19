import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from '../lib/api';
import { useRouter } from '../lib/router';
import type { DetectionSettings, GenerateResponse, GraphPayload, Overview, SettingsPayload } from '../types';

export interface Toast {
  id: number;
  kind: 'success' | 'error' | 'info';
  title: string;
  message?: string;
}

type MutationKind = 'pipeline' | 'generate' | 'settings' | null;

interface AppDataValue {
  overview: Overview | null;
  graph: GraphPayload | null;
  settingsPayload: SettingsPayload | null;
  coreStatus: 'loading' | 'ready' | 'error';
  coreError: string | null;
  dataVersion: number;
  mutation: MutationKind;
  generateOpen: boolean;
  openGenerate: () => void;
  closeGenerate: () => void;
  reloadCore: () => Promise<void>;
  runPipeline: () => Promise<void>;
  generateDataset: (
    config: { seed: number; accountCount: number; clusterCount: number; merchantCount: number },
    options?: { redirect?: boolean },
  ) => Promise<GenerateResponse>;
  applySettings: (patch: Partial<DetectionSettings>) => Promise<SettingsPayload>;
  resetSettings: () => Promise<SettingsPayload>;
  toasts: Toast[];
  pushToast: (toast: Omit<Toast, 'id'>) => void;
  dismissToast: (id: number) => void;
}

const AppDataContext = createContext<AppDataValue | null>(null);

export function AppDataProvider({ children }: { children: ReactNode }) {
  const { navigate } = useRouter();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [graph, setGraph] = useState<GraphPayload | null>(null);
  const [settingsPayload, setSettingsPayload] = useState<SettingsPayload | null>(null);
  const [coreStatus, setCoreStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [coreError, setCoreError] = useState<string | null>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const [mutation, setMutation] = useState<MutationKind>(null);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  const loadSeq = useRef(0);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<Toast, 'id'>) => {
      toastId.current += 1;
      const id = toastId.current;
      setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
      window.setTimeout(() => dismissToast(id), toast.kind === 'error' ? 7000 : 4800);
    },
    [dismissToast],
  );

  const reloadCore = useCallback(async () => {
    const seq = ++loadSeq.current;
    const [ov, gr, st] = await Promise.all([api.overview(), api.graph(), api.settings()]);
    if (seq !== loadSeq.current) return;
    setOverview(ov);
    setGraph(gr);
    setSettingsPayload(st);
    setCoreStatus('ready');
    setCoreError(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [ov, gr, st] = await Promise.all([api.overview(), api.graph(), api.settings()]);
        if (cancelled) return;
        setOverview(ov);
        setGraph(gr);
        setSettingsPayload(st);
        setCoreStatus('ready');
      } catch (err) {
        if (cancelled) return;
        setCoreError(err instanceof Error ? err.message : 'Failed to load workspace data');
        setCoreStatus('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const runPipeline = useCallback(async () => {
    if (mutation) return;
    setMutation('pipeline');
    try {
      const res = await api.runPipeline();
      await reloadCore();
      setDataVersion((v) => v + 1);
      pushToast({
        kind: 'success',
        title: 'Analysis pipeline re-run',
        message: `${res.summary.flaggedAccounts} flagged accounts across ${res.summary.clusters} clusters · completed in ${Math.round(res.summary.durationMs)} ms`,
      });
    } catch (err) {
      pushToast({ kind: 'error', title: 'Pipeline run failed', message: err instanceof Error ? err.message : 'Unexpected error' });
    } finally {
      setMutation(null);
    }
  }, [mutation, reloadCore, pushToast]);

  const generateDataset = useCallback(
    async (config: { seed: number; accountCount: number; clusterCount: number; merchantCount: number }, options?: { redirect?: boolean }) => {
      setMutation('generate');
      try {
        const res = await api.generate(config);
        await reloadCore();
        setDataVersion((v) => v + 1);
        setGenerateOpen(false);
        if (options?.redirect !== false) navigate('/', { scroll: true });
        pushToast({
          kind: 'success',
          title: `Dataset ${res.dataset.datasetId} generated`,
          message: `${res.summary.accounts} accounts · ${res.summary.transactions} transactions · ${res.summary.clusters} suspicious clusters detected in ${Math.round(res.summary.durationMs)} ms`,
        });
        return res;
      } catch (err) {
        if (err instanceof ApiError) throw err;
        throw new ApiError(err instanceof Error ? err.message : 'Generation failed', 0);
      } finally {
        setMutation(null);
      }
    },
    [navigate, reloadCore, pushToast],
  );

  const applySettings = useCallback(
    async (patch: Partial<DetectionSettings>) => {
      setMutation('settings');
      try {
        const updated = await api.updateSettings(patch);
        setSettingsPayload(updated);
        await reloadCore();
        setDataVersion((v) => v + 1);
        pushToast({
          kind: 'success',
          title: 'Detection settings applied',
          message: `Pipeline re-scored the current dataset · ${updated.impact.flaggedAccounts} flagged accounts · ${updated.impact.clusters} clusters`,
        });
        return updated;
      } catch (err) {
        throw err;
      } finally {
        setMutation(null);
      }
    },
    [pushToast, reloadCore],
  );

  const resetSettings = useCallback(async () => {
    setMutation('settings');
    try {
      const updated = await api.resetSettings();
      setSettingsPayload(updated);
      await reloadCore();
      setDataVersion((v) => v + 1);
      pushToast({ kind: 'success', title: 'Model defaults restored', message: 'The dataset was re-scored with the default detection thresholds.' });
      return updated;
    } finally {
      setMutation(null);
    }
  }, [pushToast, reloadCore]);

  const value = useMemo<AppDataValue>(
    () => ({
      overview,
      graph,
      settingsPayload,
      coreStatus,
      coreError,
      dataVersion,
      mutation,
      generateOpen,
      openGenerate: () => setGenerateOpen(true),
      closeGenerate: () => {
        if (mutation !== 'generate') setGenerateOpen(false);
      },
      reloadCore,
      runPipeline,
      generateDataset,
      applySettings,
      resetSettings,
      toasts,
      pushToast,
      dismissToast,
    }),
    [overview, graph, settingsPayload, coreStatus, coreError, dataVersion, mutation, generateOpen, reloadCore, runPipeline, generateDataset, applySettings, resetSettings, toasts, pushToast, dismissToast],
  );

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}

export function useAppData(): AppDataValue {
  const ctx = useContext(AppDataContext);
  if (!ctx) throw new Error('useAppData must be used inside AppDataProvider');
  return ctx;
}
