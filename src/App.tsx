import { useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileArchive,
  FileSpreadsheet,
  FolderOpen,
  Layers,
  Settings2,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  decodeFitBuffer,
  getDatasetRows,
  rowsToCsv,
  type ConversionOptions,
  type ConvertedFitFile,
  type ExportDatasetType,
} from './engine/fitConverter';

interface RawEntry {
  id: string;
  fileName: string;
  bytes: Uint8Array;
}

function formatDuration(sec: number | null): string {
  if (sec === null) return '-';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0
    ? `${h}h ${String(m).padStart(2, '0')}m`
    : `${m}m ${String(rem).padStart(2, '0')}s`;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function baseNameWithoutExt(name: string): string {
  return name.replace(/\.(fit|FIT)$/i, '');
}

export function App() {
  const [options, setOptions] = useState<ConversionOptions>({
    convertSemicirclesToDeg: true,
    includeDerivedUnits: true,
    includeAllRawFields: true,
    timestampFormat: 'iso',
  });
  const [dataset, setDataset] = useState<ExportDatasetType>('records');
  const [rawEntries, setRawEntries] = useState<RawEntry[]>([]);
  const [files, setFiles] = useState<ConvertedFitFile[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    done: number;
    total: number;
    label: string;
  } | null>(null);
  const [zipBusy, setZipBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const processRawBatch = async (
    incoming: { fileName: string; bytes: Uint8Array }[],
    currentOptions: ConversionOptions,
    replaceAll = false,
  ) => {
    if (incoming.length === 0) return;

    const newRaw: RawEntry[] = [];
    const newConverted: ConvertedFitFile[] = [];

    for (let i = 0; i < incoming.length; i++) {
      const item = incoming[i];
      setBatchProgress({
        done: i,
        total: incoming.length,
        label: `Decoding ${item.fileName}...`,
      });
      const converted = decodeFitBuffer(item.bytes, item.fileName, currentOptions);
      newRaw.push({ id: converted.id, fileName: item.fileName, bytes: item.bytes });
      newConverted.push(converted);

      // Yield periodically so large batches (100s of files) keep laptop UI smooth
      if (i % 4 === 3) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    setBatchProgress(null);
    if (replaceAll) {
      setRawEntries(newRaw);
      setFiles(newConverted);
      setSelectedId(newConverted[0]?.id ?? null);
    } else {
      setRawEntries((prev) => [...prev, ...newRaw]);
      setFiles((prev) => [...prev, ...newConverted]);
      setSelectedId((prev) => prev ?? newConverted[0]?.id ?? null);
    }

    const okCount = newConverted.filter((f) => f.status === 'ok').length;
    setNotice(
      `Decoded ${okCount} of ${newConverted.length} FIT file(s) locally with zero upload.`,
    );
  };

  const handleIncomingFileList = async (fileList: FileList | File[]) => {
    const allFiles = Array.from(fileList);
    const extracted: { fileName: string; bytes: Uint8Array }[] = [];

    setBatchProgress({
      done: 0,
      total: allFiles.length,
      label: 'Reading selected files...',
    });

    for (const f of allFiles) {
      const lower = f.name.toLowerCase();
      if (lower.endsWith('.fit')) {
        const buf = await f.arrayBuffer();
        extracted.push({ fileName: f.name, bytes: new Uint8Array(buf) });
      } else if (lower.endsWith('.zip')) {
        try {
          const zip = await JSZip.loadAsync(await f.arrayBuffer());
          const zipEntries = Object.values(zip.files).filter(
            (entry) => !entry.dir && entry.name.toLowerCase().endsWith('.fit'),
          );
          for (const ze of zipEntries) {
            const bytes = await ze.async('uint8array');
            const shortName = ze.name.split('/').pop() || ze.name;
            extracted.push({ fileName: shortName, bytes });
          }
        } catch {
          // ignore invalid zip
        }
      }
    }

    if (extracted.length === 0) {
      setBatchProgress(null);
      setNotice('No .fit files found in selection (also supports .zip archives containing .fit files).');
      return;
    }

    await processRawBatch(extracted, options, false);
  };

  const updateOptionsAndReDecode = async (next: ConversionOptions) => {
    setOptions(next);
    if (rawEntries.length > 0) {
      await processRawBatch(
        rawEntries.map((r) => ({ fileName: r.fileName, bytes: r.bytes })),
        next,
        true,
      );
    }
  };

  const selectedFile = useMemo(
    () => files.find((f) => f.id === selectedId) ?? files[0] ?? null,
    [files, selectedId],
  );

  const previewRows = useMemo(() => {
    if (!selectedFile) return [];
    return getDatasetRows(selectedFile, dataset);
  }, [selectedFile, dataset]);

  const previewColumns = useMemo(() => {
    const cols: string[] = [];
    const seen = new Set<string>();
    for (const row of previewRows.slice(0, 50)) {
      for (const k of Object.keys(row)) {
        if (!seen.has(k)) {
          seen.add(k);
          cols.push(k);
        }
      }
    }
    return cols;
  }, [previewRows]);

  const totalOkFiles = files.filter((f) => f.status === 'ok').length;
  const totalRowsForDataset = files.reduce(
    (sum, f) => sum + getDatasetRows(f, dataset).length,
    0,
  );

  const handleDownloadSingleCsv = (file: ConvertedFitFile) => {
    const rows = getDatasetRows(file, dataset);
    const csv = rowsToCsv(rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    triggerDownload(blob, `${baseNameWithoutExt(file.fileName)}_${dataset}.csv`);
  };

  const handleDownloadCombinedCsv = () => {
    const allRows = files.flatMap((f) =>
      f.status === 'ok' ? getDatasetRows(f, dataset) : [],
    );
    if (allRows.length === 0) return;
    const csv = rowsToCsv(allRows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    triggerDownload(blob, `combined_${totalOkFiles}_rides_${dataset}.csv`);
  };

  const handleDownloadZip = async () => {
    const okFiles = files.filter((f) => f.status === 'ok');
    if (okFiles.length === 0) return;
    setZipBusy(true);
    try {
      const zip = new JSZip();
      const allRows: Record<string, unknown>[] = [];
      for (const f of okFiles) {
        const rows = getDatasetRows(f, dataset);
        allRows.push(...rows);
        if (rows.length > 0) {
          zip.file(
            `${baseNameWithoutExt(f.fileName)}_${dataset}.csv`,
            rowsToCsv(rows),
          );
        }
      }
      if (allRows.length > 0) {
        zip.file(`_combined_${dataset}.csv`, rowsToCsv(allRows));
      }
      const blob = await zip.generateAsync({ type: 'blob' });
      triggerDownload(blob, `fit-csv-export-${dataset}.zip`);
    } finally {
      setZipBusy(false);
    }
  };

  const handleClearAll = () => {
    setRawEntries([]);
    setFiles([]);
    setSelectedId(null);
    setNotice(null);
  };

  return (
    <div className="min-h-screen lg:h-screen flex flex-col bg-[#090d14] text-slate-100 lg:overflow-hidden">
      {/* Header */}
      <header className="h-14 shrink-0 border-b border-slate-800/90 bg-[#0b1019] px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-lg bg-gradient-to-br from-emerald-500/20 to-cyan-500/20 border border-emerald-500/40 flex items-center justify-center shrink-0">
            <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold tracking-tight text-slate-100">
                FIT → CSV Converter
              </h1>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                NO FILE LIMIT • 100% LOCAL LAPTOP
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              Garmin / ANT+ binary .FIT to CSV • Records with Lap #, Lap Summaries & Sessions
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Add .FIT / .ZIP Files</span>
          </button>

          <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-cyan-400" />
            <span>Select Folder</span>
          </button>

          {files.length > 0 && (
            <button
              type="button"
              onClick={handleClearAll}
              className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/60 border border-slate-800 text-slate-400 hover:text-rose-300 cursor-pointer"
              title="Clear Queue"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".fit,.FIT,.zip"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) handleIncomingFileList(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            webkitdirectory=""
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) handleIncomingFileList(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
      </header>

      {notice && (
        <div className="bg-emerald-950/40 border-b border-emerald-500/30 px-4 py-1.5 flex items-center justify-between text-xs text-emerald-200 shrink-0">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-emerald-400 hover:text-emerald-200 font-semibold cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Split Workspace */}
      <main className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)] gap-3 p-3">
        {/* Left Sidebar: Dropzone + Options + File Queue */}
        <aside className="flex flex-col min-h-[420px] lg:min-h-0 gap-3">
          {/* Drag & Drop Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) {
                handleIncomingFileList(e.dataTransfer.files);
              }
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`rounded-xl border-2 border-dashed p-4 text-center cursor-pointer transition-colors shrink-0 ${
              isDragging
                ? 'border-emerald-400 bg-emerald-500/10'
                : 'border-slate-700/80 bg-[#0d1420] hover:border-cyan-500/60'
            }`}
          >
            <Upload className="w-6 h-6 text-emerald-400 mx-auto mb-1.5" />
            <div className="text-xs font-semibold text-slate-100">
              Drop unlimited .FIT files or .ZIP here
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              Or click to browse • Processed offline in your browser
            </div>
            {batchProgress && (
              <div className="mt-2.5 space-y-1">
                <div className="text-[11px] text-cyan-300 font-medium">
                  {batchProgress.label} ({batchProgress.done}/{batchProgress.total})
                </div>
                <div className="h-1.5 bg-slate-900 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-400 transition-all"
                    style={{
                      width: `${Math.round((batchProgress.done / Math.max(1, batchProgress.total)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Export Dataset & Options */}
          <div className="rounded-xl border border-slate-800 bg-[#0b1019] p-3 space-y-2.5 shrink-0 text-xs">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <Settings2 className="w-3.5 h-3.5 text-cyan-400" />
              <span>CSV Export Mode & Options</span>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'records', label: 'Records + Lap #' },
                  { id: 'laps', label: 'Laps Summary' },
                  { id: 'sessions', label: 'Session Summary' },
                  { id: 'events', label: 'Events Log' },
                ] as { id: ExportDatasetType; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDataset(tab.id)}
                  className={`py-1.5 px-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                    dataset === tab.id
                      ? 'bg-cyan-500/20 border-cyan-500/60 text-cyan-200'
                      : 'bg-slate-900/80 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="space-y-1.5 pt-1 text-[11px] text-slate-300">
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span>Semicircles → Decimal Lat/Lon (°)</span>
                <input
                  type="checkbox"
                  checked={options.convertSemicirclesToDeg}
                  onChange={(e) =>
                    updateOptionsAndReDecode({
                      ...options,
                      convertSemicirclesToDeg: e.target.checked,
                    })
                  }
                  className="accent-emerald-400"
                />
              </label>

              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span>Include km/h & km columns</span>
                <input
                  type="checkbox"
                  checked={options.includeDerivedUnits}
                  onChange={(e) =>
                    updateOptionsAndReDecode({
                      ...options,
                      includeDerivedUnits: e.target.checked,
                    })
                  }
                  className="accent-emerald-400"
                />
              </label>

              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span>Include all extra/developer fields</span>
                <input
                  type="checkbox"
                  checked={options.includeAllRawFields}
                  onChange={(e) =>
                    updateOptionsAndReDecode({
                      ...options,
                      includeAllRawFields: e.target.checked,
                    })
                  }
                  className="accent-emerald-400"
                />
              </label>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span>Timestamp Format</span>
                <select
                  value={options.timestampFormat}
                  onChange={(e) =>
                    updateOptionsAndReDecode({
                      ...options,
                      timestampFormat: e.target.value as 'iso' | 'local',
                    })
                  }
                  className="bg-slate-900 border border-slate-700 rounded px-2 py-0.5 text-[11px]"
                >
                  <option value="iso">ISO-8601 UTC</option>
                  <option value="local">Local Time</option>
                </select>
              </div>
            </div>
          </div>

          {/* Batch Queue List */}
          <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-slate-800 bg-[#0b1019] overflow-hidden">
            <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between text-xs shrink-0">
              <span className="font-semibold text-slate-200">
                Loaded Files ({files.length})
              </span>
              <span className="text-[11px] text-slate-400 tabular-nums">
                {totalRowsForDataset.toLocaleString()} {dataset} rows
              </span>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70">
              {files.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  No files loaded yet. Drop your `.fit` files or select your rides folder.
                </div>
              ) : (
                files.map((f) => {
                  const active = selectedFile?.id === f.id;
                  const rowsLen = getDatasetRows(f, dataset).length;
                  return (
                    <div
                      key={f.id}
                      onClick={() => setSelectedId(f.id)}
                      className={`px-3 py-2 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        active ? 'bg-slate-800/80' : 'hover:bg-slate-900/70'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {f.status === 'ok' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          ) : (
                            <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                          )}
                          <span className="text-xs font-medium text-slate-100 truncate">
                            {f.fileName}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums pl-5">
                          {f.status === 'ok'
                            ? `${rowsLen.toLocaleString()} rows • ${f.lapCount} laps • ${f.summary.distanceKm ?? '-'} km`
                            : f.errorMessage}
                        </div>
                      </div>

                      {f.status === 'ok' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDownloadSingleCsv(f);
                          }}
                          className="p-1.5 rounded-md bg-slate-900 hover:bg-emerald-500/20 text-slate-300 hover:text-emerald-300 border border-slate-700/70 shrink-0 cursor-pointer"
                          title={`Download ${baseNameWithoutExt(f.fileName)}_${dataset}.csv`}
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Batch Download Actions */}
            {totalOkFiles > 0 && (
              <div className="p-2.5 border-t border-slate-800 bg-[#090d14] grid grid-cols-2 gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleDownloadCombinedCsv}
                  className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 text-xs font-semibold cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Merged CSV</span>
                </button>
                <button
                  type="button"
                  disabled={zipBusy}
                  onClick={handleDownloadZip}
                  className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-xs font-bold cursor-pointer"
                >
                  <FileArchive className="w-3.5 h-3.5" />
                  <span>{zipBusy ? 'Zipping...' : 'All as .ZIP'}</span>
                </button>
              </div>
            )}
          </div>
        </aside>

        {/* Right Pane: Ride Summary + Live CSV Preview Table */}
        <section className="flex flex-col min-h-[460px] lg:min-h-0 rounded-xl border border-slate-800 bg-[#0b1019] overflow-hidden">
          {!selectedFile ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div className="max-w-md space-y-2">
                <FileSpreadsheet className="w-10 h-10 text-slate-600 mx-auto" />
                <h2 className="text-sm font-semibold text-slate-200">
                  Ready for Unlimited FIT → CSV Conversion
                </h2>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Click <strong className="text-emerald-300">Add .FIT / .ZIP Files</strong> or{' '}
                  <strong className="text-cyan-300">Select Folder</strong> to load all your ride files at once.
                  Every file stays on your laptop and exports cleanly as individual CSVs, a merged master CSV, or a ZIP archive.
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Selected File Summary Header */}
              <div className="p-3 border-b border-slate-800 bg-[#0d1420] flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div>
                  <div className="text-xs font-bold text-slate-100">
                    {selectedFile.fileName}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                    {selectedFile.summary.sport} • {selectedFile.summary.startTime} •{' '}
                    {selectedFile.recordCount.toLocaleString()} records •{' '}
                    {selectedFile.lapCount} laps
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px] tabular-nums">
                  <div className="px-2.5 py-1 rounded-md bg-slate-900 border border-slate-800">
                    <span className="text-slate-400">Dist: </span>
                    <strong className="text-slate-100">
                      {selectedFile.summary.distanceKm ?? '-'} km
                    </strong>
                  </div>
                  <div className="px-2.5 py-1 rounded-md bg-slate-900 border border-slate-800">
                    <span className="text-slate-400">Timer: </span>
                    <strong className="text-slate-100">
                      {formatDuration(selectedFile.summary.timerSeconds)}
                    </strong>
                  </div>
                  <div className="px-2.5 py-1 rounded-md bg-slate-900 border border-slate-800">
                    <span className="text-slate-400">Avg Speed: </span>
                    <strong className="text-cyan-300">
                      {selectedFile.summary.avgSpeedKmh ?? '-'} km/h
                    </strong>
                  </div>
                  <div className="px-2.5 py-1 rounded-md bg-slate-900 border border-slate-800">
                    <span className="text-slate-400">Avg HR: </span>
                    <strong className="text-rose-300">
                      {selectedFile.summary.avgHeartRate ?? '-'} bpm
                    </strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDownloadSingleCsv(selectedFile)}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download CSV</span>
                  </button>
                </div>
              </div>

              {/* CSV Preview Table */}
              <div className="px-3 py-1.5 border-b border-slate-800/80 bg-[#090d14] flex items-center justify-between text-[11px] text-slate-400 shrink-0">
                <span>
                  Previewing <strong className="text-slate-200">{dataset}</strong> ({Math.min(100, previewRows.length)} of {previewRows.length.toLocaleString()} rows • {previewColumns.length} columns)
                </span>
                <span>Full dataset included on download</span>
              </div>

              <div className="flex-1 overflow-auto">
                {previewRows.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No `{dataset}` messages present in this FIT file.
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse text-[11px] tabular-nums">
                    <thead className="sticky top-0 bg-slate-900 border-b border-slate-800 z-10">
                      <tr>
                        <th className="px-2.5 py-2 text-slate-500 font-semibold border-r border-slate-800/80">
                          #
                        </th>
                        {previewColumns.map((col) => (
                          <th
                            key={col}
                            className="px-2.5 py-2 text-slate-300 font-semibold whitespace-nowrap border-r border-slate-800/60"
                          >
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {previewRows.slice(0, 100).map((row, idx) => (
                        <tr key={idx} className="hover:bg-slate-900/50">
                          <td className="px-2.5 py-1.5 text-slate-500 border-r border-slate-800/60">
                            {idx + 1}
                          </td>
                          {previewColumns.map((col) => (
                            <td
                              key={col}
                              className="px-2.5 py-1.5 text-slate-200 whitespace-nowrap border-r border-slate-800/40 max-w-[220px] truncate"
                            >
                              {row[col] !== undefined && row[col] !== null
                                ? String(row[col])
                                : ''}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}

export default App;
