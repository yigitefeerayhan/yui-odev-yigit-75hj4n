import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  Info,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import { uploadCsvFile } from '../api';
import { ImportJobSummary } from '../types';
import { downloadDemoCsvTemplate } from '../utils/sampleCsvTemplate';

interface UploadItemState {
  localId: string;
  filename: string;
  progress: number;
  status: 'uploading' | 'queued' | 'error';
  message?: string;
}

interface UploadDropzoneProps {
  apiKey: string;
  onUploaded: (job: ImportJobSummary) => void;
  onNotify: (type: 'success' | 'info' | 'error', title: string, description?: string) => void;
}

const COLUMN_SPECS = [
  { name: 'Customer ID', rule: 'Zorunlu · Benzersiz · Maks. 64 karakter' },
  { name: 'First Name / Last Name', rule: 'Zorunlu · 2–100 karakter · Türkçe harfler destekli' },
  { name: 'National ID', rule: 'Zorunlu · Benzersiz · 11 hane TCKN mod 10 (boşluk/tire temizlenir)' },
  { name: 'Email', rule: 'Zorunlu · Benzersiz · RFC uyumlu · Küçük harfe normalize edilir' },
  {
    name: 'Phone',
    rule: 'Zorunlu · +90, 05xx, 5xx, 0212, 0090 veya uluslararası → E.164 (+90…)',
  },
  { name: 'Birth Date', rule: 'Zorunlu · YYYY-MM-DD, DD.MM.YYYY veya DD/MM/YYYY (≥ 1900)' },
  { name: 'Created Date', rule: 'Zorunlu · ISO-8601 veya DD.MM.YYYY HH:mm · Birth Date sonrası' },
];

export function UploadDropzone({ apiKey, onUploaded, onNotify }: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploads, setUploads] = useState<UploadItemState[]>([]);
  const [showSchema, setShowSchema] = useState(false);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;

    const entries = Array.from(fileList).map((file) => ({
      localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
    }));

    const initialStates: UploadItemState[] = entries.map(({ localId, file }) => ({
      localId,
      filename: file.name,
      progress: 0,
      status: 'uploading',
    }));

    setUploads((prev) => [...initialStates, ...prev].slice(0, 6));

    await Promise.all(
      entries.map(async ({ localId, file }) => {
        try {
          const job = await uploadCsvFile(apiKey, file, (percent) => {
            setUploads((prev) =>
              prev.map((item) =>
                item.localId === localId ? { ...item, progress: percent } : item,
              ),
            );
          });

          setUploads((prev) =>
            prev.map((item) =>
              item.localId === localId
                ? {
                    ...item,
                    progress: 100,
                    status: 'queued',
                    message: `İşlem #${job.id.slice(0, 8)} kuyruğa alındı`,
                  }
                : item,
            ),
          );
          onNotify('success', 'CSV dosyası kuyruğa alındı', `${file.name} arka planda işleniyor.`);
          onUploaded(job);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Yükleme başarısız';
          setUploads((prev) =>
            prev.map((item) =>
              item.localId === localId ? { ...item, status: 'error', message: msg } : item,
            ),
          );
          onNotify('error', 'Yükleme başarısız', `${file.name}: ${msg}`);
        }
      }),
    );

    if (inputRef.current) {
      inputRef.current.value = '';
    }
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    void handleFiles(e.dataTransfer.files);
  };

  const handleDownloadDemo = (e: React.MouseEvent) => {
    e.stopPropagation();
    downloadDemoCsvTemplate();
    onNotify(
      'info',
      'Örnek test CSV indirildi',
      '14 geçerli (farklı telefon biçimleri), 4 hatalı ve 2 mükerrer satır içerir.',
    );
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition-all ${
          isDragging
            ? 'border-indigo-500 bg-indigo-50/70 dark:border-indigo-400 dark:bg-indigo-950/40'
            : 'border-slate-300 bg-slate-50/60 hover:border-indigo-400 hover:bg-indigo-50/30 dark:border-slate-700 dark:bg-slate-950/50 dark:hover:border-indigo-500 dark:hover:bg-indigo-950/20'
        }`}
      >
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-100 text-indigo-600 shadow-sm dark:bg-indigo-950 dark:text-indigo-400">
          <UploadCloud className="h-6 w-6" />
        </div>
        <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
          CSV dosyalarını buraya sürükleyin veya seçmek için tıklayın
        </p>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Tek dosyada 1 milyon satıra kadar · Virgül (,) veya noktalı virgül (;) · Çoklu dosya paralel işleme · Maks. 250 MB
        </p>
        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv"
          multiple
          className="hidden"
          onChange={(e) => void handleFiles(e.target.files)}
        />
      </div>

      {/* Action Strip: Demo Template + Format Guide */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setShowSchema((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
        >
          <Info className="h-3.5 w-3.5 text-indigo-500" />
          Beklenen 8 Sütun &amp; Validasyon Kuralları
          {showSchema ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>

        <button
          type="button"
          onClick={handleDownloadDemo}
          className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 dark:hover:bg-indigo-900/60"
        >
          <Download className="h-3.5 w-3.5" />
          Örnek Test CSV İndir (20 Satır)
        </button>
      </div>

      {showSchema && (
        <div className="mt-3 grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50/80 p-4 text-xs sm:grid-cols-2 lg:grid-cols-3 dark:border-slate-800 dark:bg-slate-950/60">
          {COLUMN_SPECS.map((col) => (
            <div
              key={col.name}
              className="rounded-lg border border-slate-200/80 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900"
            >
              <p className="font-mono font-semibold text-indigo-700 dark:text-indigo-400">
                {col.name}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">{col.rule}</p>
            </div>
          ))}
        </div>
      )}

      {uploads.length > 0 && (
        <div className="mt-4 space-y-2">
          {uploads.map((item) => (
            <div
              key={item.localId}
              className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <FileSpreadsheet className="h-4 w-4 shrink-0 text-slate-500" />
                <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                  {item.filename}
                </span>
              </div>

              {item.status === 'uploading' && (
                <div className="flex items-center gap-2">
                  <div className="h-1.5 w-28 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                    <div
                      className="h-full bg-indigo-600 transition-all"
                      style={{ width: `${item.progress}%` }}
                    />
                  </div>
                  <span className="w-9 text-right font-medium text-indigo-700 dark:text-indigo-400">
                    {item.progress}%
                  </span>
                </div>
              )}

              {item.status === 'queued' && (
                <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" />
                  {item.message}
                </span>
              )}

              {item.status === 'error' && (
                <span className="inline-flex items-center gap-1 font-medium text-rose-700 dark:text-rose-400">
                  <XCircle className="h-4 w-4" />
                  {item.message}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
