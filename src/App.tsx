import { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Columns3,
  Download,
  FileArchive,
  FileSpreadsheet,
  Filter,
  FolderOpen,
  Layers,
  Map as MapIcon,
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
import {
  downsampleRecords,
  exportToGeoJson,
  exportToGpx,
  exportToTcx,
  filterRowColumns,
} from './engine/exporters';
import { RideCharts } from './components/RideCharts';

interface RawEntry {
  id: string;
  key: string;
  fileName: string;
  bytes: Uint8Array;
}

const PRESETS_KEY = 'fit_to_csv_selected_columns_v1';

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
  const [sampleIntervalSec, setSampleIntervalSec] = useState<number>(1);
  const [viewMode, setViewMode] = useState<'table' | 'charts'>('table');

  // Column picker state (null = all columns)
  const [showColumnPicker, setShowColumnPicker] = useState(false);
  const [selectedColumns, setSelectedColumns] = useState<string[] | null>(() => {
    try {
      const saved = window.localStorage.getItem(PRESETS_KEY);
      if (!saved) return null;
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      if (selectedColumns === null) {
        window.localStorage.removeItem(PRESETS_KEY);
      } else {
        window.localStorage.setItem(PRESETS_KEY, JSON.stringify(selectedColumns));
      }
    } catch {
      // ignore storage errors
    }
  }, [selectedColumns]);

  // Filters
  const [sportFilter, setSportFilter] = useState<string>('all');
  const [minDistanceKm, setMinDistanceKm] = useState<number>(0);
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');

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

    const existingKeys = new Set(replaceAll ? [] : rawEntries.map((r) => r.key));
    const newRaw: RawEntry[] = [];
    const newConverted: ConvertedFitFile[] = [];
    let skippedDuplicates = 0;

    for (let i = 0; i < incoming.length; i++) {
      const item = incoming[i];
      const dedupKey = `${item.fileName.toLowerCase()}:${item.bytes.byteLength}`;
      if (!replaceAll && existingKeys.has(dedupKey)) {
        skippedDuplicates++;
        continue;
      }
      existingKeys.add(dedupKey);

      setBatchProgress({
        done: i,
        total: incoming.length,
        label: `Decoding ${item.fileName}...`,
      });
      const converted = decodeFitBuffer(item.bytes, item.fileName, currentOptions);
      newRaw.push({
        id: converted.id,
        key: dedupKey,
        fileName: item.fileName,
        bytes: item.bytes,
      });
      newConverted.push(converted);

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
    const dupText =
      skippedDuplicates > 0 ? ` (skipped ${skippedDuplicates} duplicate file(s))` : '';
    setNotice(
      `Decoded ${okCount} of ${newConverted.length} FIT file(s) locally with zero upload${dupText}.`,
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

  // Distinct sports for filter dropdown
  const availableSports = useMemo(() => {
    const set = new Set<string>();
    for (const f of files) {
      if (f.status === 'ok' && f.summary.sport && f.summary.sport !== '-') {
        set.add(f.summary.sport);
      }
    }
    return Array.from(set).sort();
  }, [files]);

  // Filtered files list
  const filteredFiles = useMemo(() => {
    return files.filter((f) => {
      if (sportFilter !== 'all' && f.summary.sport !== sportFilter) return false;
      if (minDistanceKm > 0 && (f.summary.distanceKm ?? 0) < minDistanceKm) return false;
      if (dateFrom && f.summary.startTime !== '-') {
        const d = f.summary.startTime.slice(0, 10);
        if (d < dateFrom) return false;
      }
      if (dateTo && f.summary.startTime !== '-') {
        const d = f.summary.startTime.slice(0, 10);
        if (d > dateTo) return false;
      }
      return true;
    });
  }, [files, sportFilter, minDistanceKm, dateFrom, dateTo]);

  // Aggregate batch stats across filtered valid files
  const batchStats = useMemo(() => {
    const ok = filteredFiles.filter((f) => f.status === 'ok');
    const totalDistanceKm = ok.reduce((s, f) => s + (f.summary.distanceKm ?? 0), 0);
    const totalTimerSec = ok.reduce((s, f) => s + (f.summary.timerSeconds ?? 0), 0);
    const totalAscentM = ok.reduce((s, f) => s + (f.summary.totalAscentM ?? 0), 0);
    const totalLaps = ok.reduce((s, f) => s + f.lapCount, 0);
    return {
      count: ok.length,
      totalDistanceKm: Number(totalDistanceKm.toFixed(1)),
      totalHours: Number((totalTimerSec / 3600).toFixed(1)),
      totalAscentM: Math.round(totalAscentM),
      totalLaps,
    };
  }, [filteredFiles]);

  const selectedFile = useMemo(
    () => filteredFiles.find((f) => f.id === selectedId) ?? filteredFiles[0] ?? null,
    [filteredFiles, selectedId],
  );

  // Transform dataset rows with downsampling (for records)
  const getPreparedRows = (file: ConvertedFitFile, forDataset: ExportDatasetType) => {
    const raw = getDatasetRows(file, forDataset);
    return forDataset === 'records' ? downsampleRecords(raw, sampleIntervalSec) : raw;
  };

  const allColumnsForSelected = useMemo(() => {
    if (!selectedFile) return [];
    const rows = getPreparedRows(selectedFile, dataset);
    const cols: string[] = [];
    const seen = new Set<string>();
    for (const row of rows.slice(0, 50)) {
      for (const k of Object.keys(row)) {
        if (!seen.has(k)) {
          seen.add(k);
          cols.push(k);
        }
      }
    }
    return cols;
  }, [selectedFile, dataset, sampleIntervalSec]);

  const previewRows = useMemo(() => {
    if (!selectedFile) return [];
    const prepared = getPreparedRows(selectedFile, dataset);
    return filterRowColumns(prepared, selectedColumns);
  }, [selectedFile, dataset, sampleIntervalSec, selectedColumns]);

  const previewColumns = useMemo(() => {
    if (selectedColumns && selectedColumns.length > 0) {
      return selectedColumns.filter((c) => allColumnsForSelected.includes(c));
    }
    return allColumnsForSelected;
  }, [selectedColumns, allColumnsForSelected]);

  const totalRowsForDataset = filteredFiles.reduce(
    (sum, f) => sum + getPreparedRows(f, dataset).length,
    0,
  );

  const handleDownloadSingleCsv = (file: ConvertedFitFile) => {
    const rows = filterRowColumns(getPreparedRows(file, dataset), selectedColumns);
    const csv = rowsToCsv(rows);
    const suffix = dataset === 'records' && sampleIntervalSec > 1 ? `_${sampleIntervalSec}s` : '';
    triggerDownload(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      `${baseNameWithoutExt(file.fileName)}_${dataset}${suffix}.csv`,
    );
  };

  const handleDownloadAltFormat = (file: ConvertedFitFile, fmt: 'gpx' | 'tcx' | 'geojson') => {
    const recs = downsampleRecords(file.records, sampleIntervalSec);
    if (fmt === 'gpx') {
      triggerDownload(
        new Blob([exportToGpx(file, recs)], { type: 'application/gpx+xml' }),
        `${baseNameWithoutExt(file.fileName)}.gpx`,
      );
    } else if (fmt === 'tcx') {
      triggerDownload(
        new Blob([exportToTcx(file, recs)], { type: 'application/vnd.garmin.tcx+xml' }),
        `${baseNameWithoutExt(file.fileName)}.tcx`,
      );
    } else {
      triggerDownload(
        new Blob([exportToGeoJson(file, recs)], { type: 'application/geo+json' }),
        `${baseNameWithoutExt(file.fileName)}.geojson`,
      );
    }
  };

  const handleDownloadCombinedCsv = () => {
    const allRows = filteredFiles.flatMap((f) =>
      f.status === 'ok'
        ? filterRowColumns(getPreparedRows(f, dataset), selectedColumns)
        : [],
    );
    if (allRows.length === 0) return;
    const csv = rowsToCsv(allRows);
    const suffix = dataset === 'records' && sampleIntervalSec > 1 ? `_${sampleIntervalSec}s` : '';
    triggerDownload(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      `combined_${batchStats.count}_rides_${dataset}${suffix}.csv`,
    );
  };

  const handleDownloadZip = async () => {
    const okFiles = filteredFiles.filter((f) => f.status === 'ok');
    if (okFiles.length === 0) return;
    setZipBusy(true);
    try {
      const zip = new JSZip();
      const allRows: Record<string, unknown>[] = [];
      for (const f of okFiles) {
        const rows = filterRowColumns(getPreparedRows(f, dataset), selectedColumns);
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

  const applyPreset = (preset: 'all' | 'gps_hr' | 'power_speed' | 'minimal') => {
    if (preset === 'all') {
      setSelectedColumns(null);
    } else if (preset === 'gps_hr') {
      setSelectedColumns([
        'source_file',
        'timestamp',
        'lap_number',
        'latitude_deg',
        'longitude_deg',
        'altitude_m',
        'heart_rate_bpm',
        'cadence_rpm',
      ]);
    } else if (preset === 'power_speed') {
      setSelectedColumns([
        'source_file',
        'timestamp',
        'lap_number',
        'distance_km',
        'speed_kmh',
        'power_w',
        'cadence_rpm',
        'heart_rate_bpm',
      ]);
    } else {
      setSelectedColumns([
        'source_file',
        'timestamp',
        'lap_number',
        'distance_km',
        'speed_kmh',
        'heart_rate_bpm',
      ]);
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
              <span className="hidden sm:inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                NO FILE LIMIT • 100% LOCAL LAPTOP
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              CSV, GPX, TCX & GeoJSON • Downsampling, Route Map & Lap Telemetry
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
            <span>Add .FIT / .ZIP</span>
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

      {/* Batch Summary Dashboard */}
      {files.length > 0 && (
        <div className="bg-[#0a0f18] border-b border-slate-800/90 px-4 py-1.5 flex flex-wrap items-center justify-between gap-3 text-[11px] tabular-nums shrink-0">
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-slate-400">Rides: <strong className="text-slate-100">{batchStats.count}</strong></span>
            <span className="text-slate-400">Total Dist: <strong className="text-emerald-300">{batchStats.totalDistanceKm.toLocaleString()} km</strong></span>
            <span className="text-slate-400">Total Time: <strong className="text-cyan-300">{batchStats.totalHours} h</strong></span>
            <span className="text-slate-400">Total Ascent: <strong className="text-amber-300">{batchStats.totalAscentM.toLocaleString()} m</strong></span>
            <span className="text-slate-400">Laps: <strong className="text-slate-100">{batchStats.totalLaps}</strong></span>
          </div>
          <div className="flex items-center gap-2 text-slate-400">
            <Filter className="w-3 h-3 text-cyan-400" />
            <select
              value={sportFilter}
              onChange={(e) => setSportFilter(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-[11px] text-slate-200"
            >
              <option value="all">All Sports</option>
              {availableSports.map((sp) => (
                <option key={sp} value={sp}>{sp}</option>
              ))}
            </select>
            <input
              type="number"
              min={0}
              placeholder="Min km"
              value={minDistanceKm || ''}
              onChange={(e) => setMinDistanceKm(Number(e.target.value) || 0)}
              className="w-16 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-[11px] text-slate-200"
            />
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-[10px] text-slate-200"
              title="Date from"
            />
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-[10px] text-slate-200"
              title="Date to"
            />
          </div>
        </div>
      )}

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
        {/* Left Sidebar */}
        <aside className="flex flex-col min-h-[420px] lg:min-h-0 gap-2.5">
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
            className={`rounded-xl border-2 border-dashed p-3 text-center cursor-pointer transition-colors shrink-0 ${
              isDragging
                ? 'border-emerald-400 bg-emerald-500/10'
                : 'border-slate-700/80 bg-[#0d1420] hover:border-cyan-500/60'
            }`}
          >
            <Upload className="w-5 h-5 text-emerald-400 mx-auto mb-1" />
            <div className="text-xs font-semibold text-slate-100">
              Drop unlimited .FIT or .ZIP files
            </div>
            <div className="text-[10px] text-slate-400">
              Auto-deduplicates overlapping folders • 100% offline
            </div>
            {batchProgress && (
              <div className="mt-2 space-y-1">
                <div className="text-[10px] text-cyan-300 font-medium">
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

          {/* Export Mode & Options */}
          <div className="rounded-xl border border-slate-800 bg-[#0b1019] p-3 space-y-2 shrink-0 text-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <Settings2 className="w-3.5 h-3.5 text-cyan-400" />
                <span>Export Mode & Sampling</span>
              </div>
              <button
                type="button"
                onClick={() => setShowColumnPicker((v) => !v)}
                className="flex items-center gap-1 px-2 py-0.5 rounded border border-slate-700 bg-slate-900 text-[10px] text-cyan-300 cursor-pointer"
              >
                <Columns3 className="w-3 h-3" />
                <span>Columns</span>
              </button>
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

            {dataset === 'records' && (
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300 pt-0.5">
                <span>Record Interval (Downsample)</span>
                <select
                  value={sampleIntervalSec}
                  onChange={(e) => setSampleIntervalSec(Number(e.target.value))}
                  className="bg-slate-900 border border-slate-700 rounded px-2 py-0.5 text-[11px]"
                >
                  <option value={1}>1s (All rows)</option>
                  <option value={5}>Every 5s</option>
                  <option value={10}>Every 10s</option>
                  <option value={30}>Every 30s</option>
                  <option value={60}>Every 60s</option>
                </select>
              </div>
            )}

            {showColumnPicker && allColumnsForSelected.length > 0 && (
              <div className="rounded-lg border border-slate-800 bg-slate-950/90 p-2 space-y-1.5 text-[10px]">
                <div className="flex flex-wrap gap-1">
                  <button type="button" onClick={() => applyPreset('all')} className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 cursor-pointer">All</button>
                  <button type="button" onClick={() => applyPreset('gps_hr')} className="px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300 cursor-pointer">GPS+HR</button>
                  <button type="button" onClick={() => applyPreset('power_speed')} className="px-1.5 py-0.5 rounded bg-slate-800 text-emerald-300 cursor-pointer">Power+Spd</button>
                  <button type="button" onClick={() => applyPreset('minimal')} className="px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 cursor-pointer">Minimal</button>
                </div>
                <div className="max-h-28 overflow-y-auto grid grid-cols-2 gap-1 pt-1">
                  {allColumnsForSelected.map((col) => {
                    const checked = selectedColumns === null || selectedColumns.includes(col);
                    return (
                      <label key={col} className="flex items-center gap-1 truncate cursor-pointer text-slate-300">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const base = selectedColumns ?? [...allColumnsForSelected];
                            if (base.includes(col)) {
                              const next = base.filter((c) => c !== col);
                              setSelectedColumns(next.length > 0 ? next : [col]);
                            } else {
                              setSelectedColumns([...base, col]);
                            }
                          }}
                          className="accent-emerald-400"
                        />
                        <span className="truncate">{col}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-1 pt-0.5 text-[11px] text-slate-300">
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
                <span>Include extra/developer fields</span>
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
              <div className="flex items-center justify-between gap-2">
                <span>Timestamp</span>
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

          {/* Batch Queue */}
          <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-slate-800 bg-[#0b1019] overflow-hidden">
            <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between text-xs shrink-0">
              <span className="font-semibold text-slate-200">
                Files ({filteredFiles.length}/{files.length})
              </span>
              <span className="text-[11px] text-slate-400 tabular-nums">
                {totalRowsForDataset.toLocaleString()} rows
              </span>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70">
              {filteredFiles.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  {files.length === 0
                    ? 'Drop .fit files or select a folder to begin.'
                    : 'No files match the active filters.'}
                </div>
              ) : (
                filteredFiles.map((f) => {
                  const active = selectedFile?.id === f.id;
                  const rowsLen = getPreparedRows(f, dataset).length;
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

            {batchStats.count > 0 && (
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

        {/* Right Pane: Summary + Table / Charts View */}
        <section className="flex flex-col min-h-[460px] lg:min-h-0 rounded-xl border border-slate-800 bg-[#0b1019] overflow-hidden">
          {!selectedFile ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div className="max-w-md space-y-2">
                <FileSpreadsheet className="w-10 h-10 text-slate-600 mx-auto" />
                <h2 className="text-sm font-semibold text-slate-200">
                  Unlimited Local FIT → CSV / GPX / TCX / GeoJSON
                </h2>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Click <strong className="text-emerald-300">Add .FIT / .ZIP</strong> or{' '}
                  <strong className="text-cyan-300">Select Folder</strong> to load rides.
                  Preview route maps and HR/speed/elevation charts offline before exporting.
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
                    {formatDuration(selectedFile.summary.timerSeconds)} •{' '}
                    {selectedFile.summary.distanceKm ?? '-'} km •{' '}
                    {selectedFile.summary.avgHeartRate ?? '-'} bpm avg
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => handleDownloadSingleCsv(selectedFile)}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadAltFormat(selectedFile, 'gpx')}
                    className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-200 font-semibold cursor-pointer"
                  >
                    GPX
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadAltFormat(selectedFile, 'tcx')}
                    className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-amber-200 font-semibold cursor-pointer"
                  >
                    TCX
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadAltFormat(selectedFile, 'geojson')}
                    className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-emerald-200 font-semibold cursor-pointer"
                  >
                    GeoJSON
                  </button>
                </div>
              </div>

              {/* View Mode Switcher */}
              <div className="px-3 py-1.5 border-b border-slate-800/80 bg-[#090d14] flex items-center justify-between text-[11px] shrink-0">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setViewMode('table')}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                      viewMode === 'table'
                        ? 'bg-slate-800 text-slate-100'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <FileSpreadsheet className="w-3 h-3" />
                    <span>CSV Preview</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('charts')}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                      viewMode === 'charts'
                        ? 'bg-slate-800 text-cyan-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <MapIcon className="w-3 h-3" />
                    <span>Route Map & Charts</span>
                  </button>
                </div>
                <span className="text-slate-400 tabular-nums flex items-center gap-1.5">
                  <Activity className="w-3 h-3 text-emerald-400" />
                  {dataset === 'records' && sampleIntervalSec > 1
                    ? `Downsampled ${sampleIntervalSec}s • `
                    : ''}
                  {Math.min(100, previewRows.length)} / {previewRows.length.toLocaleString()} rows • {previewColumns.length} cols
                </span>
              </div>

              {viewMode === 'charts' ? (
                <RideCharts records={selectedFile.records} />
              ) : (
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
              )}
            </>
          )}
        </section>
      </main>
    </div>
  );
}

export default App;
