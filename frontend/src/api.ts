import {
  CustomerRecord,
  DashboardStats,
  HealthResponse,
  ImportErrorRecord,
  ImportErrorType,
  ImportJobDetail,
  ImportJobStatus,
  ImportJobSummary,
  PaginatedResult,
} from './types';

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api/v1';

export const DEFAULT_API_KEY =
  import.meta.env.VITE_API_KEY ?? 'yui-dev-api-key-2026';

async function apiFetch<T>(path: string, apiKey: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'X-API-Key': apiKey,
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error?.message) {
        message = body.error.message;
      }
    } catch {
      // ignore non-json error bodies
    }
    throw new Error(message);
  }

  return res.json() as Promise<T>;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch(`${API_BASE}/health`);
  return res.json() as Promise<HealthResponse>;
}

export async function fetchStats(apiKey: string): Promise<DashboardStats> {
  const res = await apiFetch<{ data: DashboardStats }>('/imports/stats', apiKey);
  return res.data;
}

export async function fetchJobs(
  apiKey: string,
  params: { page: number; limit: number; status?: ImportJobStatus | ''; search?: string },
): Promise<PaginatedResult<ImportJobSummary>> {
  const qs = new URLSearchParams({
    page: String(params.page),
    limit: String(params.limit),
  });
  if (params.status) qs.set('status', params.status);
  if (params.search) qs.set('search', params.search);

  const res = await apiFetch<{ data: PaginatedResult<ImportJobSummary> }>(
    `/imports?${qs.toString()}`,
    apiKey,
  );
  return res.data;
}

export async function fetchJobDetail(apiKey: string, jobId: string): Promise<ImportJobDetail> {
  const res = await apiFetch<{ data: ImportJobDetail }>(`/imports/${jobId}`, apiKey);
  return res.data;
}

export async function fetchJobErrors(
  apiKey: string,
  jobId: string,
  params: { page: number; limit: number; errorType?: ImportErrorType | '' },
): Promise<PaginatedResult<ImportErrorRecord>> {
  const qs = new URLSearchParams({
    page: String(params.page),
    limit: String(params.limit),
  });
  if (params.errorType) qs.set('errorType', params.errorType);

  const res = await apiFetch<{ data: PaginatedResult<ImportErrorRecord> }>(
    `/imports/${jobId}/errors?${qs.toString()}`,
    apiKey,
  );
  return res.data;
}

export async function fetchCustomers(
  apiKey: string,
  params: { page: number; limit: number; search?: string; jobId?: string },
): Promise<PaginatedResult<CustomerRecord>> {
  const qs = new URLSearchParams({
    page: String(params.page),
    limit: String(params.limit),
  });
  if (params.search) qs.set('search', params.search);
  if (params.jobId) qs.set('jobId', params.jobId);

  const res = await apiFetch<{ data: PaginatedResult<CustomerRecord> }>(
    `/customers?${qs.toString()}`,
    apiKey,
  );
  return res.data;
}

export function uploadCsvFile(
  apiKey: string,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<ImportJobSummary> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}/imports`);
    xhr.setRequestHeader('X-API-Key', apiKey);

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && onProgress) {
        onProgress(Math.round((evt.loaded / evt.total) * 100));
      }
    };

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(parsed.data as ImportJobSummary);
        } else {
          reject(new Error(parsed?.error?.message ?? `Yükleme hatası (${xhr.status})`));
        }
      } catch {
        reject(new Error(`Sunucudan geçersiz yanıt alındı (${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error('Ağ hatası: Sunucuya ulaşılamadı.'));

    const formData = new FormData();
    formData.append('file', file);
    xhr.send(formData);
  });
}

export async function downloadErrorReportCsv(
  apiKey: string,
  jobId: string,
  errorType?: ImportErrorType | '',
): Promise<void> {
  const qs = errorType ? `?errorType=${encodeURIComponent(errorType)}` : '';
  const res = await fetch(`${API_BASE}/imports/${jobId}/errors/export${qs}`, {
    headers: { 'X-API-Key': apiKey },
  });

  if (!res.ok) {
    throw new Error(`Hata raporu indirilemedi (HTTP ${res.status})`);
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `error-report-${jobId}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
