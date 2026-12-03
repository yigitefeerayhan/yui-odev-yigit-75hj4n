import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Database,
  Eye,
  FileSpreadsheet,
  KeyRound,
  Moon,
  RefreshCw,
  Search,
  Sun,
  Users,
  Zap,
} from 'lucide-react';
import {
  DEFAULT_API_KEY,
  fetchCustomers,
  fetchHealth,
  fetchJobs,
  fetchStats,
} from './api';
import { JobDetailModal } from './components/JobDetailModal';
import { StatusBadge } from './components/StatusBadge';
import { ToastContainer, ToastItem } from './components/ToastContainer';
import { UploadDropzone } from './components/UploadDropzone';
import {
  CustomerRecord,
  DashboardStats,
  HealthResponse,
  ImportJobStatus,
  ImportJobSummary,
  PaginatedResult,
} from './types';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} sn`;
}

function computeThroughput(job: ImportJobSummary): number | null {
  if (!job.durationMs || job.durationMs <= 0 || job.processedRows <= 0) return null;
  return Math.round((job.processedRows / job.durationMs) * 1000);
}

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('yui-theme') === 'dark';
    } catch {
      return false;
    }
  });

  const [apiKey, setApiKey] = useState(DEFAULT_API_KEY);
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [activeTab, setActiveTab] = useState<'jobs' | 'customers'>('jobs');

  const [initialLoading, setInitialLoading] = useState(true);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [stats, setStats] = useState<DashboardStats | null>(null);

  const [jobsData, setJobsData] = useState<PaginatedResult<ImportJobSummary> | null>(null);
  const [jobsPage, setJobsPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<ImportJobStatus | ''>('');
  const [jobSearch, setJobSearch] = useState('');
  const [debouncedJobSearch, setDebouncedJobSearch] = useState('');

  const [customersData, setCustomersData] = useState<PaginatedResult<CustomerRecord> | null>(null);
  const [customersPage, setCustomersPage] = useState(1);
  const [customerSearch, setCustomerSearch] = useState('');
  const [debouncedCustomerSearch, setDebouncedCustomerSearch] = useState('');
  const [customerJobFilter, setCustomerJobFilter] = useState('');

  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const prevJobStatusRef = useRef<Map<string, ImportJobStatus>>(new Map());

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('yui-theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage restrictions
    }
  }, [darkMode]);

  const addToast = useCallback(
    (type: ToastItem['type'], title: string, description?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, type, title, description }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    [],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedJobSearch(jobSearch), 250);
    return () => clearTimeout(t);
  }, [jobSearch]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedCustomerSearch(customerSearch), 250);
    return () => clearTimeout(t);
  }, [customerSearch]);

  const refreshAll = useCallback(async () => {
    try {
      setErrorBanner(null);
      const [h, s, j] = await Promise.all([
        fetchHealth().catch(() => null),
        fetchStats(apiKey),
        fetchJobs(apiKey, {
          page: jobsPage,
          limit: 10,
          status: statusFilter,
          search: debouncedJobSearch,
        }),
      ]);

      // Emit completion toast when a tracked job transitions from PENDING/PROCESSING to terminal
      for (const job of j.items) {
        const prev = prevJobStatusRef.current.get(job.id);
        if (
          (prev === 'PENDING' || prev === 'PROCESSING') &&
          (job.status === 'COMPLETED' ||
            job.status === 'PARTIALLY_COMPLETED' ||
            job.status === 'FAILED')
        ) {
          addToast(
            job.status === 'FAILED' ? 'error' : 'success',
            `${job.originalFilename} tamamlandı`,
            `${job.successfulRows.toLocaleString('tr-TR')} başarılı · ${job.failedRows.toLocaleString('tr-TR')} hatalı · ${job.duplicateRows.toLocaleString('tr-TR')} mükerrer`,
          );
        }
        prevJobStatusRef.current.set(job.id, job.status);
      }

      setHealth(h);
      setStats(s);
      setJobsData(j);

      if (activeTab === 'customers') {
        const c = await fetchCustomers(apiKey, {
          page: customersPage,
          limit: 15,
          search: debouncedCustomerSearch,
          jobId: customerJobFilter || undefined,
        });
        setCustomersData(c);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Veriler alınırken hata oluştu');
    } finally {
      setInitialLoading(false);
    }
  }, [
    apiKey,
    jobsPage,
    statusFilter,
    debouncedJobSearch,
    activeTab,
    customersPage,
    debouncedCustomerSearch,
    customerJobFilter,
    addToast,
  ]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const hasActiveJob =
    (stats?.activeJobs ?? 0) > 0 ||
    (jobsData?.items.some((j) => j.status === 'PENDING' || j.status === 'PROCESSING') ?? false);

  useEffect(() => {
    if (!hasActiveJob) return;
    const timer = setInterval(() => {
      void refreshAll();
    }, 1500);
    return () => clearInterval(timer);
  }, [hasActiveJob, refreshAll]);

  // Analytics derived from recent jobs
  const recentJobs = jobsData?.items ?? [];
  const totalRecentSuccess = recentJobs.reduce((a, j) => a + j.successfulRows, 0);
  const totalRecentFailed = recentJobs.reduce((a, j) => a + j.failedRows, 0);
  const totalRecentDup = recentJobs.reduce((a, j) => a + j.duplicateRows, 0);
  const totalRecentAll = totalRecentSuccess + totalRecentFailed + totalRecentDup;

  const throughputs = recentJobs
    .map(computeThroughput)
    .filter((v): v is number => v !== null);
  const avgThroughput =
    throughputs.length > 0
      ? Math.round(throughputs.reduce((a, b) => a + b, 0) / throughputs.length)
      : null;

  const heapMb = health?.memoryMb?.heapUsed ?? 0;
  const rssMb = health?.memoryMb?.rss ?? 0;
  const heapBarPct = Math.min(100, Math.round((heapMb / 256) * 100));

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-sm">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
                YUI Veri Aktarım Sistemi
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Yüksek Hacimli CSV Müşteri İçe Aktarım &amp; İzleme Paneli
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Live Telemetry Pill */}
            <div
              className={`hidden items-center gap-2.5 rounded-full border px-3 py-1 text-xs font-medium md:inline-flex ${
                health?.status === 'ok'
                  ? 'border-emerald-200 bg-emerald-50/80 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  health?.status === 'ok' ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'
                }`}
              />
              <span>{health?.status === 'ok' ? 'API Aktif' : 'API Bağlantısı Yok'}</span>
              {health?.memoryMb && (
                <span className="inline-flex items-center gap-1 border-l border-emerald-200 pl-2 font-mono text-[11px] dark:border-emerald-800">
                  <Cpu className="h-3 w-3" />
                  {heapMb} MB Heap · {rssMb} MB RSS
                </span>
              )}
            </div>

            <a
              href="/api/docs"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Swagger API</span>
            </a>

            <button
              onClick={() => setShowKeyInput((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              title="API Anahtarı Ayarları"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">API Key</span>
            </button>

            <button
              onClick={() => setDarkMode((d) => !d)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-amber-300 dark:hover:bg-slate-700"
              title={darkMode ? 'Açık Tema' : 'Koyu Tema'}
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {showKeyInput && (
          <div className="border-t border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-950">
            <div className="mx-auto flex max-w-7xl items-center gap-3 sm:px-2 lg:px-4">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                X-API-Key:
              </label>
              <input
                type="text"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                className="w-72 rounded-lg border border-slate-300 bg-white px-3 py-1 font-mono text-xs text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              />
              <button
                onClick={() => {
                  void refreshAll();
                  addToast('info', 'API Anahtarı güncellendi');
                }}
                className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-700"
              >
                Uygula
              </button>
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {errorBanner && (
          <div className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-300">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{errorBanner}</span>
            </div>
            <button onClick={() => void refreshAll()} className="text-xs font-semibold underline">
              Tekrar Dene
            </button>
          </div>
        )}

        {/* KPI Cards with Skeleton Loading */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {initialLoading ? (
            Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="h-24 animate-pulse rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="h-3 w-28 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="mt-4 h-7 w-20 rounded bg-slate-200 dark:bg-slate-800" />
              </div>
            ))
          ) : (
            <>
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-200 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-800">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Toplam Dosya İşlemi
                  </span>
                  <FileSpreadsheet className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                </div>
                <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-white">
                  {(stats?.totalJobs ?? 0).toLocaleString('tr-TR')}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-blue-200 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-blue-800">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Aktif İşlemler
                  </span>
                  <Activity
                    className={`h-4 w-4 text-blue-600 dark:text-blue-400 ${
                      hasActiveJob ? 'animate-pulse' : ''
                    }`}
                  />
                </div>
                <p className="mt-2 text-2xl font-bold text-blue-700 dark:text-blue-400">
                  {(stats?.activeJobs ?? 0).toLocaleString('tr-TR')}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-emerald-200 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-emerald-800">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Merkezi Müşteri Kaydı
                  </span>
                  <Users className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                </div>
                <p className="mt-2 text-2xl font-bold text-emerald-700 dark:text-emerald-400">
                  {(stats?.totalCustomers ?? 0).toLocaleString('tr-TR')}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-amber-200 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-amber-800">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Ayrıştırılan Hata / Mükerrer
                  </span>
                  <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                </div>
                <p className="mt-2 text-2xl font-bold text-amber-700 dark:text-amber-400">
                  {(stats?.totalErrors ?? 0).toLocaleString('tr-TR')}
                </p>
              </div>
            </>
          )}
        </section>

        {/* Compact Analytics & Live Memory Bar */}
        {!initialLoading && (totalRecentAll > 0 || health?.memoryMb) && (
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-2 dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Son İşlemler Veri Kalitesi Dağılımı
                </span>
                {avgThroughput !== null && (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                    <Zap className="h-3.5 w-3.5" />
                    Ort. Hız: {avgThroughput.toLocaleString('tr-TR')} satır/sn
                  </span>
                )}
              </div>
              {totalRecentAll > 0 ? (
                <>
                  <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className="bg-emerald-500 transition-all duration-500"
                      style={{ width: `${(totalRecentSuccess / totalRecentAll) * 100}%` }}
                      title={`Başarılı: ${totalRecentSuccess}`}
                    />
                    <div
                      className="bg-rose-500 transition-all duration-500"
                      style={{ width: `${(totalRecentFailed / totalRecentAll) * 100}%` }}
                      title={`Hatalı: ${totalRecentFailed}`}
                    />
                    <div
                      className="bg-amber-500 transition-all duration-500"
                      style={{ width: `${(totalRecentDup / totalRecentAll) * 100}%` }}
                      title={`Mükerrer: ${totalRecentDup}`}
                    />
                  </div>
                  <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-slate-600 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" />
                      Başarılı: {((totalRecentSuccess / totalRecentAll) * 100).toFixed(1)}%
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-rose-500" />
                      Hatalı: {((totalRecentFailed / totalRecentAll) * 100).toFixed(1)}%
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-amber-500" />
                      Mükerrer: {((totalRecentDup / totalRecentAll) * 100).toFixed(1)}%
                    </span>
                  </div>
                </>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  İlk dosya yüklendiğinde kalite dağılımı burada görünecektir.
                </p>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Canlı Sunucu Belleği
                </span>
                <span className="font-mono text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                  {heapMb} MB Heap
                </span>
              </div>
              <div className="h-3 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-indigo-500 transition-all duration-500"
                  style={{ width: `${Math.max(4, heapBarPct)}%` }}
                />
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>RSS: {rssMb} MB</span>
                <span>Stream Backpressure Aktif</span>
              </div>
            </div>
          </section>
        )}

        {/* Upload Dropzone */}
        <UploadDropzone
          apiKey={apiKey}
          onNotify={addToast}
          onUploaded={() => {
            setJobsPage(1);
            void refreshAll();
          }}
        />

        {/* Workspace Tabs */}
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 pt-4 dark:border-slate-800">
            <div className="flex gap-6">
              <button
                onClick={() => setActiveTab('jobs')}
                className={`border-b-2 pb-3 text-sm font-semibold transition ${
                  activeTab === 'jobs'
                    ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Aktarım Geçmişi &amp; Takip
              </button>
              <button
                onClick={() => setActiveTab('customers')}
                className={`border-b-2 pb-3 text-sm font-semibold transition ${
                  activeTab === 'customers'
                    ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Aktarılan Müşteriler
              </button>
            </div>

            <button
              onClick={() => void refreshAll()}
              className="mb-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${hasActiveJob ? 'animate-spin text-blue-600' : ''}`} />
              Yenile
            </button>
          </div>

          {activeTab === 'jobs' ? (
            <div className="p-5">
              {/* Filters */}
              <div className="mb-4 flex flex-wrap items-center gap-3">
                <div className="relative min-w-[220px] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Dosya adı veya işlem numarası ara..."
                    value={jobSearch}
                    onChange={(e) => {
                      setJobSearch(e.target.value);
                      setJobsPage(1);
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value as ImportJobStatus | '');
                    setJobsPage(1);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  <option value="">Tüm Durumlar</option>
                  <option value="PENDING">Kuyrukta (Pending)</option>
                  <option value="PROCESSING">İşleniyor (Processing)</option>
                  <option value="COMPLETED">Tamamlandı (Completed)</option>
                  <option value="PARTIALLY_COMPLETED">Kısmen Tamamlandı</option>
                  <option value="FAILED">Başarısız (Failed)</option>
                </select>
              </div>

              {/* Jobs Table */}
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs dark:divide-slate-800">
                  <thead className="bg-slate-50 font-semibold text-slate-600 dark:bg-slate-950 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Dosya &amp; İşlem No</th>
                      <th className="px-4 py-3">Durum</th>
                      <th className="px-4 py-3 text-right">İlerleme</th>
                      <th className="px-4 py-3 text-right">Başarılı</th>
                      <th className="px-4 py-3 text-right">Hatalı</th>
                      <th className="px-4 py-3 text-right">Mükerrer</th>
                      <th className="px-4 py-3 text-right">Süre / Hız</th>
                      <th className="px-4 py-3">Yüklenme</th>
                      <th className="px-4 py-3 text-right">İşlem</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800/80 dark:bg-slate-900">
                    {initialLoading ? (
                      Array.from({ length: 3 }).map((_, idx) => (
                        <tr key={idx}>
                          <td colSpan={9} className="px-4 py-4">
                            <div className="h-5 w-full animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
                          </td>
                        </tr>
                      ))
                    ) : jobsData && jobsData.items.length > 0 ? (
                      jobsData.items.map((job) => {
                        const speed = computeThroughput(job);
                        return (
                          <tr
                            key={job.id}
                            onClick={() => setSelectedJobId(job.id)}
                            className="cursor-pointer transition hover:bg-indigo-50/40 dark:hover:bg-slate-800/60"
                          >
                            <td className="px-4 py-3">
                              <p className="font-semibold text-slate-900 dark:text-slate-100">
                                {job.originalFilename}
                              </p>
                              <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                {job.id.slice(0, 13)}… · {formatBytes(job.fileSizeBytes)}
                              </p>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3">
                              <StatusBadge status={job.status} />
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-slate-700 dark:text-slate-300">
                              <div>
                                {job.processedRows.toLocaleString('tr-TR')}
                                {job.totalRows > 0 && ` / ${job.totalRows.toLocaleString('tr-TR')}`}
                              </div>
                              <div className="mt-1 flex items-center justify-end gap-1.5">
                                <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                                  <div
                                    className={`h-full rounded-full transition-all ${
                                      job.status === 'FAILED'
                                        ? 'bg-rose-500'
                                        : job.status === 'PARTIALLY_COMPLETED'
                                          ? 'bg-amber-500'
                                          : job.status === 'COMPLETED'
                                            ? 'bg-emerald-500'
                                            : 'bg-blue-500'
                                    }`}
                                    style={{ width: `${job.progressPercent}%` }}
                                  />
                                </div>
                                <span className="text-[10px] text-slate-500 dark:text-slate-400">
                                  %{job.progressPercent}
                                </span>
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                              {job.successfulRows.toLocaleString('tr-TR')}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-semibold text-rose-700 dark:text-rose-400">
                              {job.failedRows.toLocaleString('tr-TR')}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-semibold text-amber-700 dark:text-amber-400">
                              {job.duplicateRows.toLocaleString('tr-TR')}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right text-slate-600 dark:text-slate-300">
                              <div>{formatDuration(job.durationMs)}</div>
                              {speed !== null && (
                                <div className="font-mono text-[10px] text-slate-400">
                                  {speed.toLocaleString('tr-TR')} satır/sn
                                </div>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-slate-500 dark:text-slate-400">
                              {new Date(job.uploadedAt).toLocaleString('tr-TR')}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedJobId(job.id);
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50 dark:border-slate-700 dark:bg-slate-800 dark:text-indigo-300 dark:hover:bg-slate-700"
                              >
                                <Eye className="h-3.5 w-3.5" /> Detay
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td colSpan={9} className="py-10 text-center text-slate-500 dark:text-slate-400">
                          Henüz yüklenmiş bir CSV dosyası bulunmuyor. Yukarıdan örnek CSV indirip
                          sürükleyerek hemen deneyebilirsiniz.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {jobsData && jobsData.totalPages > 1 && (
                <div className="mt-4 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                  <span>
                    Toplam {jobsData.total.toLocaleString('tr-TR')} işlem · Sayfa {jobsData.page} /{' '}
                    {jobsData.totalPages}
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      disabled={jobsPage <= 1}
                      onClick={() => setJobsPage((p) => p - 1)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" /> Önceki
                    </button>
                    <button
                      disabled={jobsPage >= jobsData.totalPages}
                      onClick={() => setJobsPage((p) => p + 1)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      Sonraki <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="p-5">
              <div className="mb-4 flex flex-wrap items-center gap-3">
                <div className="relative max-w-md flex-1">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Customer ID, ad, soyad, TCKN veya e-posta ara..."
                    value={customerSearch}
                    onChange={(e) => {
                      setCustomerSearch(e.target.value);
                      setCustomersPage(1);
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                  />
                </div>
                {customerJobFilter && (
                  <span className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300">
                    İşlem Filtresi: <code className="font-mono">{customerJobFilter.slice(0, 8)}…</code>
                    <button
                      onClick={() => {
                        setCustomerJobFilter('');
                        setCustomersPage(1);
                      }}
                      className="font-bold hover:text-indigo-950 dark:hover:text-white"
                    >
                      ×
                    </button>
                  </span>
                )}
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs dark:divide-slate-800">
                  <thead className="bg-slate-50 font-semibold text-slate-600 dark:bg-slate-950 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Customer ID</th>
                      <th className="px-4 py-3">Ad Soyad</th>
                      <th className="px-4 py-3">T.C. Kimlik No</th>
                      <th className="px-4 py-3">E-posta</th>
                      <th className="px-4 py-3">Telefon (E.164)</th>
                      <th className="px-4 py-3">Doğum Tarihi</th>
                      <th className="px-4 py-3">Kayıt Tarihi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800/80 dark:bg-slate-900">
                    {customersData && customersData.items.length > 0 ? (
                      customersData.items.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono font-semibold text-slate-800 dark:text-slate-200">
                            {c.customerId}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                            {c.firstName} {c.lastName}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300">
                            {c.nationalId}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-slate-700 dark:text-slate-300">
                            {c.email}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-600 dark:text-slate-300">
                            {c.phone}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-slate-600 dark:text-slate-400">
                            {c.birthDate}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-slate-500 dark:text-slate-400">
                            {new Date(c.createdDate).toLocaleDateString('tr-TR')}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-slate-500 dark:text-slate-400">
                          Aktarılmış müşteri kaydı bulunamadı.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {customersData && customersData.totalPages > 1 && (
                <div className="mt-4 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                  <span>
                    Toplam {customersData.total.toLocaleString('tr-TR')} müşteri · Sayfa{' '}
                    {customersData.page} / {customersData.totalPages}
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      disabled={customersPage <= 1}
                      onClick={() => setCustomersPage((p) => p - 1)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" /> Önceki
                    </button>
                    <button
                      disabled={customersPage >= customersData.totalPages}
                      onClick={() => setCustomersPage((p) => p + 1)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      Sonraki <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </main>

      {selectedJobId && (
        <JobDetailModal
          apiKey={apiKey}
          jobId={selectedJobId}
          onNotify={addToast}
          onClose={() => setSelectedJobId(null)}
          onViewCustomers={(jobId) => {
            setSelectedJobId(null);
            setCustomerJobFilter(jobId);
            setCustomersPage(1);
            setActiveTab('customers');
          }}
        />
      )}

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
