import React, { useRef, useState } from 'react';
import { CheckCircle2, FileSpreadsheet, UploadCloud, XCircle } from 'lucide-react';
import { uploadCsvFile } from '../api';
import { ImportJobSummary } from '../types';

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
}

export function UploadDropzone({ apiKey, onUploaded }: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploads, setUploads] = useState<UploadItemState[]>([]);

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

    // Upload selected files concurrently to demonstrate multi-file ingestion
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
          onUploaded(job);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Yükleme başarısız';
          setUploads((prev) =>
            prev.map((item) =>
              item.localId === localId ? { ...item, status: 'error', message: msg } : item,
            ),
          );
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

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors ${
          isDragging
            ? 'border-indigo-500 bg-indigo-50/70'
            : 'border-slate-300 bg-slate-50/60 hover:border-indigo-400 hover:bg-indigo-50/30'
        }`}
      >
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-indigo-100 text-indigo-600">
          <UploadCloud className="h-6 w-6" />
        </div>
        <p className="text-sm font-semibold text-slate-800">
          CSV dosyalarını buraya sürükleyin veya seçmek için tıklayın
        </p>
        <p className="mt-1 text-xs text-slate-500">
          Tek dosyada 1 milyon satıra kadar destek · Virgül (,) veya noktalı virgül (;) · Eşzamanlı çoklu yükleme · Maks. 250 MB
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

      {uploads.length > 0 && (
        <div className="mt-4 space-y-2">
          {uploads.map((item) => (
            <div
              key={item.localId}
              className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <FileSpreadsheet className="h-4 w-4 shrink-0 text-slate-500" />
                <span className="truncate font-medium text-slate-800">{item.filename}</span>
              </div>

              {item.status === 'uploading' && (
                <div className="flex items-center gap-2">
                  <div className="h-1.5 w-28 overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full bg-indigo-600 transition-all"
                      style={{ width: `${item.progress}%` }}
                    />
                  </div>
                  <span className="w-9 text-right font-medium text-indigo-700">
                    {item.progress}%
                  </span>
                </div>
              )}

              {item.status === 'queued' && (
                <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" />
                  {item.message}
                </span>
              )}

              {item.status === 'error' && (
                <span className="inline-flex items-center gap-1 font-medium text-rose-700">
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
