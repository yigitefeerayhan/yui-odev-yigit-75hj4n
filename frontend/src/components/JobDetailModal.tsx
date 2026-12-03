import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  RefreshCw,
  X,
  Zap,
} from 'lucide-react';
import { downloadErrorReportCsv, fetchJobDetail, fetchJobErrors } from '../api';
import {
  ImportErrorRecord,
  ImportErrorType,
  ImportJobDetail,
  PaginatedResult,
} from '../types';
import { DonutChart } from './DonutChart';
import { StatusBadge } from './StatusBadge';

interface JobDetailModalProps {
  apiKey: string;
  jobId: string;
  onClose: () => void;
  onViewCustomers?: (jobId: string) => void;
  onNotify: (type: 'success' | 'info' | 'error', title: string, description?: string) => void;
}

const RAW_FIELDS: Array<{ key: string; label: string; matchCodes: string[] }> = [
  { key: 'customerId', label: 'Customer ID', matchCodes: ['CUSTOMER_ID'] },
  { key: 'firstName', label: 'First Name', matchCodes: ['FIRST_NAME'] },
  { key: 'lastName', label: 'Last Name', matchCodes: ['LAST_NAME'] },
  { key: 'nationalId', label: 'National ID (TCKN)', matchCodes: ['NATIONAL_ID'] },
  { key: 'email', label: 'Email', matchCodes: ['EMAIL'] },
  { key: 'phone', label: 'Phone', matchCodes: ['PHONE'] },
  { key: 'birthDate', label: 'Birth Date', matchCodes: ['BIRTH_DATE', 'DATE_ORDER'] },
  { key: 'createdDate', label: 'Created Date', matchCodes: ['CREATED_DATE', 'DATE_ORDER'] },
];

function formatDuration(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} sn`;
}

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('tr-TR');
}

function isFieldHighlighted(errorCode: string, errorMessage: string, matchCodes: string[]): boolean {
  if (matchCodes.some((mc) => errorCode.includes(mc))) {
    return true;
  }
  const msgLower = errorMessage.toLowerCase();
  return matchCodes.some((mc) => {
    if (mc === 'NATIONAL_ID') return msgLower.includes('kimlik') || msgLower.includes('national');
    if (mc === 'EMAIL') return msgLower.includes('e-posta') || msgLower.includes('email');
    if (mc === 'PHONE') return msgLower.includes('telefon') || msgLower.includes('phone');
    if (mc === 'FIRST_NAME') return msgLower.includes('first name');
    if (mc === 'LAST_NAME') return msgLower.includes('last name');
    if (mc === 'BIRTH_DATE') return msgLower.includes('birth date');
    if (mc === 'CREATED_DATE') return msgLower.includes('created date');
    if (mc === 'CUSTOMER_ID') return msgLower.includes('customer id');
    return false;
  });
}

export function JobDetailModal({
  apiKey,
  jobId,
  onClose,
  onViewCustomers,
  onNotify,
}: JobDetailModalProps) {
  const [detail, setDetail] = useState<ImportJobDetail | null>(null);
  const [errors, setErrors] = useState<PaginatedResult<ImportErrorRecord> | null>(null);
  const [errorTypeFilter, setErrorTypeFilter] = useState<ImportErrorType | ''>('');
  const [expandedRowId, setExpandedRowId] = useState<number | null>(null);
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
      onNotify('success', 'Hata raporu indirildi', `error-report-${jobId.slice(0, 8)}.csv`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'CSV indirilemedi';
      setLoadError(msg);
      onNotify('error', 'İndirme başarısız', msg);
    } finally {
      setDownloading(false);
    }
  };

  const handleCopyId = async () => {
    try {
      await navigator.clipboard.writeText(jobId);
      onNotify('info', 'İşlem numarası kopyalandı', jobId);
    } catch {
      onNotify('error', 'Kopyalama başarısız');
    }
  };

  const throughput =
    detail && detail.durationMs && detail.durationMs > 0 && detail.processedRows > 0
      ? Math.round((detail.processedRows / detail.durationMs) * 1000)
      : null;

  const totalErrorsInBreakdown =
    detail?.errorBreakdown.reduce((acc, item) => acc + item.count, 0) ?? 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="truncate text-lg font-semibold text-slate-900 dark:text-white">
                {detail?.originalFilename ?? 'İşlem Detayı'}
              </h2>
              {detail && <StatusBadge status={detail.status} />}
              {throughput !== null && (
                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                  <Zap className="h-3 w-3" />
                  {throughput.toLocaleString('tr-TR')} satır/sn
                </span>
              )}
            </div>
            <div className="mt-1 flex items-center gap-2">
              <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                İşlem No: {jobId}
              </p>
              <button
                onClick={() => void handleCopyId()}
                className="inline-flex items-center gap-1 rounded border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                title="İşlem numarasını kopyala"
              >
                <Copy className="h-3 w-3" /> Kopyala
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => void loadData()}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              title="Yenile"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <button
              onClick={onClose}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              title="Kapat"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6">
          {loading ? (
            <div className="space-y-4 py-6">
              <div className="h-4 w-1/3 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-20 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800"
                  />
                ))}
              </div>
            </div>
          ) : loadError ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
              {loadError}
            </div>
          ) : detail ? (
            <div className="space-y-6">
              {detail.errorSummary && (
                <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{detail.errorSummary}</span>
                </div>
              )}

              {/* Live Progress Bar */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-600 dark:text-slate-400">
                    İşlem İlerlemesi ({detail.processedRows.toLocaleString('tr-TR')}
                    {detail.totalRows > 0 && ` / ${detail.totalRows.toLocaleString('tr-TR')}`} satır)
                  </span>
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    %{detail.progressPercent} · {formatDuration(detail.durationMs)}
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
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

              {/* Visual Analytics Row: Donut Chart + Horizontal Error Breakdown */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50">
                  <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Kayıt Sonuç Dağılımı
                  </h3>
                  <DonutChart
                    successful={detail.successfulRows}
                    failed={detail.failedRows}
                    duplicates={detail.duplicateRows}
                  />
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50">
                  <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Hata Kodu Kırılımı (Tıklayarak Filtrele)
                  </h3>
                  {detail.errorBreakdown.length > 0 ? (
                    <div className="space-y-2.5">
                      {detail.errorBreakdown.slice(0, 6).map((item) => {
                        const pct =
                          totalErrorsInBreakdown > 0
                            ? Math.round((item.count / totalErrorsInBreakdown) * 100)
                            : 0;
                        const isDup = item.errorType === 'DUPLICATE';
                        return (
                          <button
                            key={`${item.errorType}-${item.errorCode}`}
                            type="button"
                            onClick={() => {
                              setErrorTypeFilter(item.errorType as ImportErrorType);
                              setPage(1);
                            }}
                            className="block w-full text-left group"
                          >
                            <div className="mb-1 flex items-center justify-between text-[11px]">
                              <span className="font-mono font-medium text-slate-700 group-hover:text-indigo-600 dark:text-slate-300 dark:group-hover:text-indigo-400">
                                {item.errorCode}
                              </span>
                              <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                                {item.count.toLocaleString('tr-TR')} ({pct}%)
                              </span>
                            </div>
                            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  isDup ? 'bg-amber-500' : 'bg-rose-500'
                                }`}
                                style={{ width: `${Math.max(4, pct)}%` }}
                              />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex h-28 items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                      Hata veya mükerrer kayıt tespit edilmedi.
                    </div>
                  )}
                </div>
              </div>

              {/* Timestamps */}
              <div className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600 sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                <div>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">Yüklenme:</span>{' '}
                  {formatDate(detail.uploadedAt)}
                </div>
                <div>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">Başlangıç:</span>{' '}
                  {formatDate(detail.startedAt)}
                </div>
                <div>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">Bitiş:</span>{' '}
                  {formatDate(detail.completedAt)}
                </div>
              </div>

              {/* Errors Table & Actions */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Hatalı ve Mükerrer Kayıtlar ({errors?.total.toLocaleString('tr-TR') ?? 0})
                    </h3>
                    <select
                      value={errorTypeFilter}
                      onChange={(e) => {
                        setErrorTypeFilter(e.target.value as ImportErrorType | '');
                        setPage(1);
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <option value="">Tümü</option>
                      <option value="VALIDATION">Validasyon Hataları</option>
                      <option value="DUPLICATE">Mükerrer Kayıtlar</option>
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {detail.successfulRows > 0 && onViewCustomers && (
                      <button
                        onClick={() => onViewCustomers(jobId)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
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
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      İpucu: Herhangi bir hata satırına tıklayarak ham CSV alanlarını detaylı inceleyebilirsiniz.
                    </p>
                    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                      <table className="min-w-full divide-y divide-slate-200 text-left text-xs dark:divide-slate-800">
                        <thead className="bg-slate-50 font-semibold text-slate-600 dark:bg-slate-950 dark:text-slate-400">
                          <tr>
                            <th className="w-8 px-3 py-2.5" />
                            <th className="px-3 py-2.5">Satır</th>
                            <th className="px-3 py-2.5">Tür</th>
                            <th className="px-3 py-2.5">Kod</th>
                            <th className="px-3 py-2.5">Hata Açıklaması</th>
                            <th className="px-3 py-2.5">Özet</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800/80 dark:bg-slate-900">
                          {errors.items.map((errItem) => {
                            const isExpanded = expandedRowId === errItem.id;
                            return (
                              <React.Fragment key={errItem.id}>
                                <tr
                                  onClick={() =>
                                    setExpandedRowId(isExpanded ? null : errItem.id)
                                  }
                                  className="cursor-pointer transition hover:bg-slate-50 dark:hover:bg-slate-800/60"
                                >
                                  <td className="px-3 py-2.5 text-slate-400">
                                    <ChevronDown
                                      className={`h-3.5 w-3.5 transition-transform ${
                                        isExpanded ? 'rotate-180 text-indigo-500' : ''
                                      }`}
                                    />
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2.5 font-mono font-semibold text-slate-700 dark:text-slate-200">
                                    #{errItem.rowNumber}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2.5">
                                    <span
                                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                        errItem.errorType === 'DUPLICATE'
                                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                          : 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                                      }`}
                                    >
                                      {errItem.errorType}
                                    </span>
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                                    {errItem.errorCode}
                                  </td>
                                  <td className="max-w-md px-3 py-2.5 text-slate-800 dark:text-slate-200">
                                    {errItem.errorMessage}
                                  </td>
                                  <td className="max-w-[180px] truncate px-3 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                    {errItem.rawData?.customerId || '—'}
                                  </td>
                                </tr>

                                {isExpanded && errItem.rawData && (
                                  <tr className="bg-slate-50/90 dark:bg-slate-950/70">
                                    <td colSpan={6} className="px-4 py-3">
                                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                                        {RAW_FIELDS.map((field) => {
                                          const value = errItem.rawData?.[field.key] ?? '';
                                          const highlighted = isFieldHighlighted(
                                            errItem.errorCode,
                                            errItem.errorMessage,
                                            field.matchCodes,
                                          );
                                          return (
                                            <div
                                              key={field.key}
                                              className={`rounded-lg border px-2.5 py-2 ${
                                                highlighted
                                                  ? 'border-rose-300 bg-rose-50 dark:border-rose-800 dark:bg-rose-950/40'
                                                  : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                                              }`}
                                            >
                                              <p
                                                className={`text-[10px] font-semibold uppercase ${
                                                  highlighted
                                                    ? 'text-rose-700 dark:text-rose-400'
                                                    : 'text-slate-500 dark:text-slate-400'
                                                }`}
                                              >
                                                {field.label}
                                              </p>
                                              <p className="mt-0.5 truncate font-mono text-xs text-slate-900 dark:text-slate-100">
                                                {value || <span className="italic text-rose-500">(boş)</span>}
                                              </p>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {errors.totalPages > 1 && (
                      <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                        <span>
                          Sayfa {errors.page} / {errors.totalPages}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            disabled={page <= 1}
                            onClick={() => setPage((p) => p - 1)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
                          >
                            <ChevronLeft className="h-3.5 w-3.5" /> Önceki
                          </button>
                          <button
                            disabled={page >= errors.totalPages}
                            onClick={() => setPage((p) => p + 1)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
                          >
                            Sonraki <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 py-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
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
