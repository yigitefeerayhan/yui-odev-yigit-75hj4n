import { ImportJobStatus } from '../types';

const STATUS_META: Record<
  ImportJobStatus,
  { label: string; bg: string; text: string; dot: string }
> = {
  PENDING: {
    label: 'Kuyrukta',
    bg: 'bg-slate-100 border-slate-200 dark:bg-slate-800 dark:border-slate-700',
    text: 'text-slate-700 dark:text-slate-300',
    dot: 'bg-slate-400',
  },
  PROCESSING: {
    label: 'İşleniyor',
    bg: 'bg-blue-50 border-blue-200 dark:bg-blue-950/60 dark:border-blue-800',
    text: 'text-blue-700 dark:text-blue-300',
    dot: 'bg-blue-500 animate-pulse',
  },
  COMPLETED: {
    label: 'Tamamlandı',
    bg: 'bg-emerald-50 border-emerald-200 dark:bg-emerald-950/60 dark:border-emerald-800',
    text: 'text-emerald-700 dark:text-emerald-300',
    dot: 'bg-emerald-500',
  },
  PARTIALLY_COMPLETED: {
    label: 'Kısmen Tamamlandı',
    bg: 'bg-amber-50 border-amber-200 dark:bg-amber-950/60 dark:border-amber-800',
    text: 'text-amber-800 dark:text-amber-300',
    dot: 'bg-amber-500',
  },
  FAILED: {
    label: 'Başarısız',
    bg: 'bg-rose-50 border-rose-200 dark:bg-rose-950/60 dark:border-rose-800',
    text: 'text-rose-700 dark:text-rose-300',
    dot: 'bg-rose-500',
  },
};

export function StatusBadge({ status }: { status: ImportJobStatus }) {
  const meta = STATUS_META[status] ?? STATUS_META.PENDING;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${meta.bg} ${meta.text}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
      {meta.label}
    </span>
  );
}
