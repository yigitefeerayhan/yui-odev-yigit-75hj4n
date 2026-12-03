import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Database,
  Eye,
  FileSpreadsheet,
  KeyRound,
  RefreshCw,
  Search,
  Users,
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

export default function App() {
  const [apiKey, setApiKey] = useState(DEFAULT_API_KEY);
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [activeTab, setActiveTab] = useState<'jobs' | 'customers'>('jobs');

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

  useEffect(() => {
    const t = setTimeout(() => setDebouncedJobSearch(jobSearch), 250);
    return () => clearTimeout(t);
  }, [jobSearch]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedCustomerSearch(customerSearch), 250);
    return () => clearTimeout(t);
  }, [customerSearch]);

  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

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
  ]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Auto-poll every 1.5s while any job is PENDING or PROCESSING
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

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-slate-900">
                YUI Veri Aktarım Sistemi
              </h1>
              <p className="text-xs text-slate-500">
                Yüksek Hacimli CSV Müşteri İçe Aktarım &amp; İzleme Paneli
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium sm:inline-flex ${
                health?.status === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-rose-200 bg-rose-50 text-rose-700'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  health?.status === 'ok' ? 'bg-emerald-500' : 'bg-rose-500'
                }`}
              />
              {health?.status === 'ok'
                ? `API Aktif · ${health.memoryMb?.heapUsed ?? 0} MB Heap`
                : 'API Bağlantısı Yok'}
            </span>

            <a
              href="/api/docs"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Swagger API
            </a>

            <button
              onClick={() => setShowKeyInput((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <KeyRound className="h-3.5 w-3.5" />
              API Key
            </button>
          </div>
        </div>

        {showKeyInput && (
          <div className="border-t border-slate-200 bg-slate-50 px-4 py-2.5">
            <div className="mx-auto flex max-w-7xl items-center gap-3 sm:px-2 lg:px-4">
              <label className="text-xs font-medium text-slate-600">X-API-Key:</label>
              <input
                type="text"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                className="w-72 rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-mono text-slate-800 focus:border-indigo-500 focus:outline-none"
              />
              <button
                onClick={() => void refreshAll()}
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
          <div className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{errorBanner}</span>
            </div>
            <button onClick={() => void refreshAll()} className="text-xs font-semibold underline">
              Tekrar Dene
            </button>
          </div>
        )}

        {/* KPI Cards */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">Toplam Dosya İşlemi</span>
              <FileSpreadsheet className="h-4 w-4 text-indigo-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900">
              {(stats?.totalJobs ?? 0).toLocaleString('tr-TR')}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">Aktif İşlemler</span>
              <Activity className="h-4 w-4 text-blue-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-blue-700">
              {(stats?.activeJobs ?? 0).toLocaleString('tr-TR')}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">Merkezi Müşteri Kaydı</span>
              <Users className="h-4 w-4 text-emerald-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-emerald-700">
              {(stats?.totalCustomers ?? 0).toLocaleString('tr-TR')}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">Ayrıştırılan Hata / Mükerrer</span>
              <AlertCircle className="h-4 w-4 text-amber-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-amber-700">
              {(stats?.totalErrors ?? 0).toLocaleString('tr-TR')}
            </p>
          </div>
        </section>

        {/* Upload Dropzone */}
        <UploadDropzone
          apiKey={apiKey}
          onUploaded={() => {
            setJobsPage(1);
            void refreshAll();
          }}
        />

        {/* Workspace Tabs */}
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 pt-4">
            <div className="flex gap-6">
              <button
                onClick={() => setActiveTab('jobs')}
                className={`border-b-2 pb-3 text-sm font-semibold transition ${
                  activeTab === 'jobs'
                    ? 'border-indigo-600 text-indigo-600'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                Aktarım Geçmişi &amp; Takip
              </button>
              <button
                onClick={() => setActiveTab('customers')}
                className={`border-b-2 pb-3 text-sm font-semibold transition ${
                  activeTab === 'customers'
                    ? 'border-indigo-600 text-indigo-600'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                Aktarılan Müşteriler
              </button>
            </div>

            <button
              onClick={() => void refreshAll()}
              className="mb-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${hasActiveJob ? 'animate-spin text-blue-600' : ''}`} />
              Yenile
            </button>
          </div>

          {activeTab === 'jobs' ? (
            <div className="p-5">
              {/* Filters */}
              <div className="mb-4 flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Dosya adı veya işlem numarası ara..."
                    value={jobSearch}
                    onChange={(e) => {
                      setJobSearch(e.target.value);
                      setJobsPage(1);
                    }}
                    className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value as ImportJobStatus | '');
                    setJobsPage(1);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none"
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
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-50 font-semibold text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Dosya &amp; İşlem No</th>
                      <th className="px-4 py-3">Durum</th>
                      <th className="px-4 py-3 text-right">İşlenen / Toplam</th>
                      <th className="px-4 py-3 text-right">Başarılı</th>
                      <th className="px-4 py-3 text-right">Hatalı</th>
                      <th className="px-4 py-3 text-right">Mükerrer</th>
                      <th className="px-4 py-3 text-right">Süre</th>
                      <th className="px-4 py-3">Yüklenme</th>
                      <th className="px-4 py-3 text-right">İşlem</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {jobsData && jobsData.items.length > 0 ? (
                      jobsData.items.map((job) => (
                        <tr
                          key={job.id}
                          onClick={() => setSelectedJobId(job.id)}
                          className="cursor-pointer transition hover:bg-indigo-50/40"
                        >
                          <td className="px-4 py-3">
                            <p className="font-semibold text-slate-900">{job.originalFilename}</p>
                            <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                              {job.id.slice(0, 13)}… · {formatBytes(job.fileSizeBytes)}
                            </p>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            <StatusBadge status={job.status} />
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-slate-700">
                            <div>
                              {job.processedRows.toLocaleString('tr-TR')}
                              {job.totalRows > 0 && ` / ${job.totalRows.toLocaleString('tr-TR')}`}
                            </div>
                            <div className="mt-1 flex items-center justify-end gap-1.5">
                              <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100">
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
                              <span className="text-[10px] text-slate-500">
                                %{job.progressPercent}
                              </span>
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-semibold text-emerald-700">
                            {job.successfulRows.toLocaleString('tr-TR')}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-semibold text-rose-700">
                            {job.failedRows.toLocaleString('tr-TR')}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-semibold text-amber-700">
                            {job.duplicateRows.toLocaleString('tr-TR')}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right text-slate-600">
                            {formatDuration(job.durationMs)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-slate-500">
                            {new Date(job.uploadedAt).toLocaleString('tr-TR')}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedJobId(job.id);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50"
                            >
                              <Eye className="h-3.5 w-3.5" /> Detay
                            </button>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={9} className="py-10 text-center text-slate-500">
                          Henüz yüklenmiş bir CSV dosyası bulunmuyor. Yukarıdan dosya yükleyerek
                          başlayabilirsiniz.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {jobsData && jobsData.totalPages > 1 && (
                <div className="mt-4 flex items-center justify-between text-xs text-slate-600">
                  <span>
                    Toplam {jobsData.total.toLocaleString('tr-TR')} işlem · Sayfa {jobsData.page} /{' '}
                    {jobsData.totalPages}
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      disabled={jobsPage <= 1}
                      onClick={() => setJobsPage((p) => p - 1)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" /> Önceki
                    </button>
                    <button
                      disabled={jobsPage >= jobsData.totalPages}
                      onClick={() => setJobsPage((p) => p + 1)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50 disabled:opacity-40"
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
                <div className="relative flex-1 max-w-md">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Customer ID, ad, soyad, TCKN veya e-posta ara..."
                    value={customerSearch}
                    onChange={(e) => {
                      setCustomerSearch(e.target.value);
                      setCustomersPage(1);
                    }}
                    className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                {customerJobFilter && (
                  <span className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs text-indigo-800">
                    İşlem Filtresi: <code className="font-mono">{customerJobFilter.slice(0, 8)}…</code>
                    <button
                      onClick={() => {
                        setCustomerJobFilter('');
                        setCustomersPage(1);
                      }}
                      className="font-bold hover:text-indigo-950"
                    >
                      ×
                    </button>
                  </span>
                )}
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-50 font-semibold text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Customer ID</th>
                      <th className="px-4 py-3">Ad Soyad</th>
                      <th className="px-4 py-3">T.C. Kimlik No</th>
                      <th className="px-4 py-3">E-posta</th>
                      <th className="px-4 py-3">Telefon</th>
                      <th className="px-4 py-3">Doğum Tarihi</th>
                      <th className="px-4 py-3">Kayıt Tarihi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {customersData && customersData.items.length > 0 ? (
                      customersData.items.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50">
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono font-semibold text-slate-800">
                            {c.customerId}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 font-medium text-slate-900">
                            {c.firstName} {c.lastName}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-700">
                            {c.nationalId}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">
                            {c.email}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-600">
                            {c.phone}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">
                            {c.birthDate}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-slate-500">
                            {new Date(c.createdDate).toLocaleDateString('tr-TR')}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-slate-500">
                          Aktarılmış müşteri kaydı bulunamadı.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {customersData && customersData.totalPages > 1 && (
                <div className="mt-4 flex items-center justify-between text-xs text-slate-600">
                  <span>
                    Toplam {customersData.total.toLocaleString('tr-TR')} müşteri · Sayfa{' '}
                    {customersData.page} / {customersData.totalPages}
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      disabled={customersPage <= 1}
                      onClick={() => setCustomersPage((p) => p - 1)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" /> Önceki
                    </button>
                    <button
                      disabled={customersPage >= customersData.totalPages}
                      onClick={() => setCustomersPage((p) => p + 1)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50 disabled:opacity-40"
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
          onClose={() => setSelectedJobId(null)}
          onViewCustomers={(jobId) => {
            setSelectedJobId(null);
            setCustomerJobFilter(jobId);
            setCustomersPage(1);
            setActiveTab('customers');
          }}
        />
      )}
    </div>
  );
}
