import type {
  AccountDetail,
  AccountListResponse,
  ClusterDetail,
  ClusterFull,
  DetectionSettings,
  GenerateResponse,
  GraphPayload,
  Overview,
  PerformancePayload,
  SearchResults,
  SettingsPayload,
  Thresholds,
  TransactionResponse,
} from '../types';

export class ApiError extends Error {
  status: number;
  fieldErrors?: Record<string, string>;

  constructor(message: string, status: number, fieldErrors?: Record<string, string>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
      },
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError('Unable to reach the MuleNet API. Confirm the server is running and try again.', 0);
  }
  let data: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const payload = (data || {}) as { error?: string; fieldErrors?: Record<string, string> };
    throw new ApiError(payload.error || `Request failed with status ${res.status}`, res.status, payload.fieldErrors);
  }
  return data as T;
}

function qs(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  }
  const str = sp.toString();
  return str ? `?${str}` : '';
}

export const api = {
  overview: (signal?: AbortSignal) => request<Overview>('/api/overview', { signal }),
  graph: (signal?: AbortSignal) => request<GraphPayload>('/api/graph', { signal }),
  settings: (signal?: AbortSignal) => request<SettingsPayload>('/api/settings', { signal }),

  transactions: (params: Record<string, string | number | undefined | null>, signal?: AbortSignal) =>
    request<TransactionResponse>(`/api/transactions${qs(params)}`, { signal }),

  accounts: (params: Record<string, string | number | undefined | null>, signal?: AbortSignal) =>
    request<AccountListResponse>(`/api/accounts${qs(params)}`, { signal }),

  account: (id: string, signal?: AbortSignal) => request<AccountDetail>(`/api/accounts/${encodeURIComponent(id)}`, { signal }),

  clusters: (signal?: AbortSignal) =>
    request<{ items: (ClusterFull & { narrative: string })[]; thresholds: Thresholds; runId: string }>('/api/clusters', { signal }),

  cluster: (id: string, signal?: AbortSignal) => request<ClusterDetail>(`/api/clusters/${encodeURIComponent(id)}`, { signal }),

  performance: (signal?: AbortSignal) => request<PerformancePayload>('/api/performance', { signal }),

  search: (q: string, signal?: AbortSignal) => request<SearchResults>(`/api/search${qs({ q })}`, { signal }),

  generate: (body: { seed: number; accountCount: number; clusterCount: number; merchantCount: number }) =>
    request<GenerateResponse>('/api/dataset/generate', { method: 'POST', body: JSON.stringify(body) }),

  runPipeline: () =>
    request<{ ok: true; runId: string; runAt: string; summary: { flaggedAccounts: number; clusters: number; highRiskAccounts: number; durationMs: number } }>(
      '/api/pipeline/run',
      { method: 'POST' },
    ),

  updateSettings: (patch: Partial<DetectionSettings>) =>
    request<SettingsPayload>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),

  resetSettings: () => request<SettingsPayload>('/api/settings/reset', { method: 'POST' }),

  exportCsvUrl: '/api/export/transactions.csv',
  exportJsonUrl: '/api/export/dataset.json',
};
