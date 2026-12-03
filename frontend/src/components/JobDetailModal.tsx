import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  RefreshCw,
  X,
} from 'lucide-react';
import { downloadErrorReportCsv, fetchJobDetail, fetchJobErrors } from '../api';
import {
  ImportErrorRecord,
  ImportErrorType,
  ImportJobDetail,
  PaginatedResult,
} from '../types';
import { StatusBadge } from './StatusBadge';

interface JobDetailModalProps {
  apiKey: string;
  jobId: string;
  onClose: () => void;
  onViewCustomers?: (jobId: string) => void;
}

function formatDuration(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} sn`;
}

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('tr-TR');
}

export function JobDetailModal({ apiKey, jobId, onClose, onViewCustomers }: JobDetailModalProps) {
  const [detail, setDetail] = useState<ImportJobDetail | null>(null);
  const [errors, setErrors] = useState<PaginatedResult<ImportErrorRecord> | null>(null);
  const [errorTypeFilter, setErrorTypeFilter] = useState<ImportErrorType | ''>('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadData = async () => {
    try {
      setLoadError(null);
      const [jobData, errorData] = await Promise.all([
        fetchJobDetail(apiKey, jobId),
        fetchJobErrors(apiKey, jobId, { page, limit: 25, errorType: errorTypeFilter }),
      ]);
      setDetail(jobData);
      setErrors(errorData);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Detay yüklenemedi');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [jobId, page, errorTypeFilter, apiKey]);

  useEffect(() => {
    if (!detail) return;
    if (detail.status !== 'PENDING' && detail.status !== 'PROCESSING') return;

    const timer = setInterval(() => {
      void loadData();
    }, 1500);

    return () => clearInterval(timer);
  }, [detail?.status, jobId, page, errorTypeFilter]);

  const handleExport = async () => {
    try {
      setDownloading(true);
      await downloadErrorReportCsv(apiKey, jobId, errorTypeFilter);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'CSV indirilemedi');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <h2 className="truncate text-lg font-semibold text-slate-900">
                {detail?.originalFilename ?? 'İşlem Detayı'}
              </h2>
              {detail && <StatusBadge status={detail.status} />}
            </div>
            <p className="mt-0.5 font-mono text-xs text-slate-500">İşlem No: {jobId}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => void loadData()}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100"
              title="Yenile"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <button
              onClick={onClose}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100"
              title="Kapat"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6">
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">Yükleniyor...</div>
          ) : loadError ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
              {loadError}
            </div>
          ) : detail ? (
            <div className="space-y-6">
              {detail.errorSummary && (
                <div className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{detail.errorSummary}</span>
                </div>
              )}

              {/* Live Progress Bar */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-600">İşlem İlerlemesi</span>
                  <span className="font-mono font-semibold text-slate-800">
                    %{detail.progressPercent}
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      detail.status === 'FAILED'
                        ? 'bg-rose-500'
                        : detail.status === 'PARTIALLY_COMPLETED'
                          ? 'bg-amber-500'
                          : detail.status === 'COMPLETED'
                            ? 'bg-emerald-500'
                            : 'bg-blue-500'
                    }`}
                    style={{ width: `${detail.progressPercent}%` }}
                  />
                </div>
              </div>

              {/* Metrics Grid */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <p className="text-xs text-slate-500">İşlenen / Toplam</p>
                  <p className="mt-1 text-lg font-bold text-slate-900">
                    {detail.processedRows.toLocaleString('tr-TR')}
                    {detail.totalRows > 0 && ` / ${detail.totalRows.toLocaleString('tr-TR')}`}
                  </p>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
                  <p className="text-xs text-emerald-700">Başarılı</p>
                  <p className="mt-1 text-lg font-bold text-emerald-800">
                    {detail.successfulRows.toLocaleString('tr-TR')}
                  </p>
                </div>
                <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3.5">
                  <p className="text-xs text-rose-700">Hatalı</p>
                  <p className="mt-1 text-lg font-bold text-rose-800">
                    {detail.failedRows.toLocaleString('tr-TR')}
                  </p>
                </div>
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
                  <p className="text-xs text-amber-800">Mükerrer</p>
                  <p className="mt-1 text-lg font-bold text-amber-900">
                    {detail.duplicateRows.toLocaleString('tr-TR')}
                  </p>
                </div>
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3.5">
                  <p className="text-xs text-indigo-700">Başarı Oranı / Süre</p>
                  <p className="mt-1 text-lg font-bold text-indigo-900">
                    %{detail.successRatePercent}
                    <span className="ml-1.5 text-xs font-normal text-indigo-700">
                      ({formatDuration(detail.durationMs)})
                    </span>
                  </p>
                </div>
              </div>

              {/* Timestamps */}
              <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600 sm:grid-cols-3">
                <div>
                  <span className="font-medium text-slate-800">Yüklenme:</span>{' '}
                  {formatDate(detail.uploadedAt)}
                </div>
                <div>
                  <span className="font-medium text-slate-800">Başlangıç:</span>{' '}
                  {formatDate(detail.startedAt)}
                </div>
                <div>
                  <span className="font-medium text-slate-800">Bitiş:</span>{' '}
                  {formatDate(detail.completedAt)}
                </div>
              </div>

              {/* Error Breakdown Badges */}
              {detail.errorBreakdown.length > 0 && (
                <div>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Hata Kırılım Özeti
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {detail.errorBreakdown.map((item) => (
                      <span
                        key={`${item.errorType}-${item.errorCode}`}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium ${
                          item.errorType === 'DUPLICATE'
                            ? 'border-amber-200 bg-amber-50 text-amber-800'
                            : 'border-rose-200 bg-rose-50 text-rose-700'
                        }`}
                      >
                        <span className="font-mono">{item.errorCode}</span>
                        <span className="rounded bg-white/80 px-1.5 py-0.5 text-[11px] font-bold">
                          {item.count.toLocaleString('tr-TR')}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Errors Table & Export */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Hatalı ve Mükerrer Kayıtlar ({errors?.total.toLocaleString('tr-TR') ?? 0})
                    </h3>
                    <select
                      value={errorTypeFilter}
                      onChange={(e) => {
                        setErrorTypeFilter(e.target.value as ImportErrorType | '');
                        setPage(1);
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none"
                    >
                      <option value="">Tümü</option>
                      <option value="VALIDATION">Validasyon Hataları</option>
                      <option value="DUPLICATE">Mükerrer Kayıtlar</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    {detail.successfulRows > 0 && onViewCustomers && (
                      <button
                        onClick={() => onViewCustomers(jobId)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100"
                      >
                        Aktarılan Müşterileri Gör ({detail.successfulRows.toLocaleString('tr-TR')})
                      </button>
                    )}
                    {(errors?.total ?? 0) > 0 && (
                      <button
                        onClick={() => void handleExport()}
                        disabled={downloading}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
                      >
                        <Download className="h-3.5 w-3.5" />
                        {downloading ? 'İndiriliyor...' : 'Hata Raporunu CSV İndir'}
                      </button>
                    )}
                  </div>
                </div>

                {errors && errors.items.length > 0 ? (
                  <>
                    <div className="overflow-x-auto rounded-xl border border-slate-200">
                      <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                        <thead className="bg-slate-50 font-semibold text-slate-600">
                          <tr>
                            <th className="px-3.5 py-2.5">Satır</th>
                            <th className="px-3.5 py-2.5">Tür</th>
                            <th className="px-3.5 py-2.5">Kod</th>
                            <th className="px-3.5 py-2.5">Hata Açıklaması</th>
                            <th className="px-3.5 py-2.5">Ham Veri Özeti</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 bg-white">
                          {errors.items.map((errItem) => (
                            <tr key={errItem.id} className="hover:bg-slate-50/80">
                              <td className="whitespace-nowrap px-3.5 py-2.5 font-mono font-semibold text-slate-700">
                                #{errItem.rowNumber}
                              </td>
                              <td className="whitespace-nowrap px-3.5 py-2.5">
                                <span
                                  className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                    errItem.errorType === 'DUPLICATE'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-rose-100 text-rose-700'
                                  }`}
                                >
                                  {errItem.errorType}
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-3.5 py-2.5 font-mono text-[11px] text-slate-600">
                                {errItem.errorCode}
                              </td>
                              <td className="max-w-md px-3.5 py-2.5 text-slate-800">
                                {errItem.errorMessage}
                              </td>
                              <td className="max-w-xs truncate px-3.5 py-2.5 font-mono text-[11px] text-slate-500">
                                {errItem.rawData
                                  ? `${errItem.rawData.customerId || '-'} | ${errItem.rawData.nationalId || '-'} | ${errItem.rawData.email || '-'}`
                                  : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {errors.totalPages > 1 && (
                      <div className="flex items-center justify-between text-xs text-slate-600">
                        <span>
                          Sayfa {errors.page} / {errors.totalPages}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            disabled={page <= 1}
                            onClick={() => setPage((p) => p - 1)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 hover:bg-slate-50 disabled:opacity-40"
                          >
                            <ChevronLeft className="h-3.5 w-3.5" /> Önceki
                          </button>
                          <button
                            disabled={page >= errors.totalPages}
                            onClick={() => setPage((p) => p + 1)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 hover:bg-slate-50 disabled:opacity-40"
                          >
                            Sonraki <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 py-8 text-center text-xs text-slate-500">
                    Bu filtreye ait hatalı veya mükerrer kayıt bulunmuyor.
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
