interface DonutChartProps {
  successful: number;
  failed: number;
  duplicates: number;
}

export function DonutChart({ successful, failed, duplicates }: DonutChartProps) {
  const total = successful + failed + duplicates;
  const radius = 44;
  const circumference = 2 * Math.PI * radius;

  const successFrac = total > 0 ? successful / total : 0;
  const failedFrac = total > 0 ? failed / total : 0;
  const dupFrac = total > 0 ? duplicates / total : 0;

  const successLen = successFrac * circumference;
  const failedLen = failedFrac * circumference;
  const dupLen = dupFrac * circumference;

  const successPct = total > 0 ? ((successful / total) * 100).toFixed(1) : '0.0';

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row">
      <div className="relative h-28 w-28 shrink-0">
        <svg viewBox="0 0 112 112" className="h-full w-full -rotate-90">
          <circle
            cx="56"
            cy="56"
            r={radius}
            fill="none"
            strokeWidth="12"
            className="stroke-slate-100 dark:stroke-slate-800"
          />
          {total > 0 && (
            <>
              <circle
                cx="56"
                cy="56"
                r={radius}
                fill="none"
                strokeWidth="12"
                strokeDasharray={`${successLen} ${circumference}`}
                strokeDashoffset={0}
                className="stroke-emerald-500 transition-all duration-500"
              />
              <circle
                cx="56"
                cy="56"
                r={radius}
                fill="none"
                strokeWidth="12"
                strokeDasharray={`${failedLen} ${circumference}`}
                strokeDashoffset={-successLen}
                className="stroke-rose-500 transition-all duration-500"
              />
              <circle
                cx="56"
                cy="56"
                r={radius}
                fill="none"
                strokeWidth="12"
                strokeDasharray={`${dupLen} ${circumference}`}
                strokeDashoffset={-(successLen + failedLen)}
                className="stroke-amber-500 transition-all duration-500"
              />
            </>
          )}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-base font-bold text-slate-900 dark:text-white">%{successPct}</span>
          <span className="text-[10px] text-slate-500 dark:text-slate-400">Başarı</span>
        </div>
      </div>

      <div className="flex-1 space-y-2 text-xs w-full">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
            Geçerli &amp; Aktarılan
          </span>
          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
            {successful.toLocaleString('tr-TR')} ({(successFrac * 100).toFixed(1)}%)
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
            Validasyon Hatası
          </span>
          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
            {failed.toLocaleString('tr-TR')} ({(failedFrac * 100).toFixed(1)}%)
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
            Mükerrer Kayıt
          </span>
          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
            {duplicates.toLocaleString('tr-TR')} ({(dupFrac * 100).toFixed(1)}%)
          </span>
        </div>
      </div>
    </div>
  );
}
