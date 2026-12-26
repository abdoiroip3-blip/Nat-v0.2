import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Download,
  Gamepad2,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  computeDatasetSummary,
  serializeDatasetToCsv,
  wrapHtmlWithNawaBridge,
  type DataCellValue,
  type GeneratedAppItem,
  type GeneratedDataItem,
  type PreviewCommand,
  type QuickPreviewCommand,
} from '../utils/commandEngine';
import {
  ensureFilenameWithExtension,
  triggerBlobDownload,
} from '../utils/scriptStudio';

interface InteractivePreviewCardProps {
  app: GeneratedAppItem;
  liveState?: Record<string, unknown>;
  pendingCommands?: PreviewCommand[];
  onArtifactStateUpdate?: (
    artifactId: string,
    state: Record<string, unknown>,
    eventNotice?: {
      eventName: string;
      payload: Record<string, unknown>;
      notifyNawa: boolean;
    }
  ) => void;
  onUpdateAppHtml?: (artifactId: string, updatedHtml: string) => void;
}

export function InteractivePreviewCard({
  app,
  liveState,
  pendingCommands,
  onArtifactStateUpdate,
  onUpdateAppHtml,
}: InteractivePreviewCardProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const sentCommandIdsRef = useRef<Set<string>>(new Set());
  const localStateRef = useRef<Record<string, unknown>>(liveState ?? {});
  const lastSelfPushedHtmlRef = useRef<string | null>(null);
  const latestSnapshotHtmlRef = useRef<string>(app.htmlCode);

  const [renderedBaseHtml, setRenderedBaseHtml] = useState<string>(app.htmlCode);
  const [iframeKey, setIframeKey] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [localState, setLocalState] = useState<Record<string, unknown>>(
    liveState ?? {}
  );

  localStateRef.current = localState;

  useEffect(() => {
    if (app.htmlCode === lastSelfPushedHtmlRef.current) {
      return;
    }
    latestSnapshotHtmlRef.current = app.htmlCode;
    setRenderedBaseHtml(app.htmlCode);
  }, [app.htmlCode]);

  const wrappedHtml = useMemo(
    () => wrapHtmlWithNawaBridge(renderedBaseHtml, app.artifactId, false),
    [renderedBaseHtml, app.artifactId]
  );

  useEffect(() => {
    if (liveState) {
      setLocalState(liveState);
    }
  }, [liveState]);

  const dispatchToIframe = (payload: Record<string, unknown>) => {
    const targetWindow = iframeRef.current?.contentWindow;
    if (!targetWindow) return;
    targetWindow.postMessage(
      {
        source: 'nawa-parent',
        artifactId: app.artifactId,
        ...payload,
      },
      '*'
    );
  };

  const dispatchCommandToIframe = (cmd: PreviewCommand) => {
    dispatchToIframe({
      type: 'command',
      command: cmd,
    });
  };

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (
        iframeRef.current?.contentWindow &&
        event.source !== iframeRef.current.contentWindow
      ) {
        return;
      }
      const msg = event.data as
        | {
            source?: string;
            artifactId?: string;
            type?: string;
            state?: Record<string, unknown>;
            summary?: string;
            eventName?: string;
            payload?: Record<string, unknown>;
            notifyNawa?: boolean;
            html?: string;
          }
        | undefined;
      if (
        !msg ||
        msg.source !== 'nawa-artifact' ||
        msg.artifactId !== app.artifactId
      ) {
        return;
      }

      if (msg.type === 'state' || msg.type === 'command_result') {
        const nextState =
          msg.state && typeof msg.state === 'object' ? msg.state : {};
        setLocalState(nextState);
        onArtifactStateUpdate?.(app.artifactId, nextState);
      } else if (msg.type === 'event') {
        const payload =
          msg.payload && typeof msg.payload === 'object' ? msg.payload : {};
        const mergedState = {
          ...localStateRef.current,
          lastEvent: msg.eventName || 'event',
          ...payload,
        };
        setLocalState(mergedState);
        onArtifactStateUpdate?.(app.artifactId, mergedState, {
          eventName: msg.eventName || 'update',
          payload,
          notifyNawa: Boolean(msg.notifyNawa),
        });
      } else if (
        msg.type === 'snapshot_html' &&
        typeof msg.html === 'string' &&
        msg.html.trim().length > 20
      ) {
        latestSnapshotHtmlRef.current = msg.html;
        lastSelfPushedHtmlRef.current = msg.html;
        onUpdateAppHtml?.(app.artifactId, msg.html);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [app.artifactId, onArtifactStateUpdate, onUpdateAppHtml]);

  useEffect(() => {
    if (!pendingCommands || pendingCommands.length === 0) return;
    const matching = pendingCommands.filter(
      (c) =>
        c.targetArtifactId === app.artifactId &&
        !sentCommandIdsRef.current.has(c.id)
    );
    if (matching.length === 0) return;

    const timer = window.setTimeout(() => {
      for (const cmd of matching) {
        sentCommandIdsRef.current.add(cmd.id);
        dispatchCommandToIframe(cmd);
      }
    }, 180);

    return () => window.clearTimeout(timer);
  }, [pendingCommands, app.artifactId]);

  const handleQuickCommandClick = (qc: QuickPreviewCommand) => {
    const cmd: PreviewCommand = {
      id: `user-cmd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      targetArtifactId: app.artifactId,
      action: qc.action,
      selector: qc.selector,
      key: qc.key,
      value: qc.value,
      jsCode: qc.jsCode,
      note: qc.label,
    };
    dispatchCommandToIframe(cmd);
  };

  const handleDownloadHtml = () => {
    const exportSource = latestSnapshotHtmlRef.current || renderedBaseHtml;
    const blob = new Blob([exportSource], { type: 'text/html;charset=utf-8' });
    triggerBlobDownload(
      blob,
      ensureFilenameWithExtension(app.title || app.artifactId, 'html')
    );
  };

  const handleReload = () => {
    setIframeKey((k) => k + 1);
  };

  const scoreText =
    typeof localState.scoreText === 'string' && localState.scoreText
      ? localState.scoreText
      : typeof localState.score === 'number' || typeof localState.score === 'string'
      ? `النقاط: ${String(localState.score)}`
      : null;

  const statusText =
    typeof localState.statusText === 'string' && localState.statusText
      ? localState.statusText
      : null;

  return (
    <div
      data-testid="interactive-preview-card"
      data-artifact-id={app.artifactId}
      data-artifact-kind={app.kind}
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 flex flex-col bg-slate-950 p-3 sm:p-5'
          : 'overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs'
      }
    >
      {/* Header Bar */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs ${
          isFullscreen
            ? 'border-slate-800 bg-slate-900 text-white rounded-t-xl'
            : 'border-slate-200 bg-slate-900 text-white'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {app.kind === 'game' ? (
            <Gamepad2 className="h-4 w-4 shrink-0 text-teal-400" aria-hidden="true" />
          ) : (
            <LayoutGrid className="h-4 w-4 shrink-0 text-teal-400" aria-hidden="true" />
          )}
          <span className="truncate font-semibold">{app.title}</span>
          <span className="rounded bg-teal-900/70 px-1.5 py-0.5 text-[10px] font-medium text-teal-200">
            {app.kind === 'game'
              ? 'لعبة حية'
              : app.kind === 'widget'
              ? 'أداة تفاعلية'
              : 'تطبيق حي'}
          </span>
          {(scoreText || statusText) && (
            <span
              data-testid="preview-live-state-text"
              className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-amber-300 font-mono-tabular"
            >
              {[scoreText, statusText].filter(Boolean).join(' · ')}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleReload}
            title="إعادة تشغيل المعاينة"
            className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 transition-colors hover:bg-slate-700 whitespace-nowrap"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            <span>إعادة</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadHtml}
            className="inline-flex min-h-[28px] items-center gap-1 rounded-md bg-teal-700 px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-teal-600 whitespace-nowrap"
          >
            <Download className="h-3 w-3" aria-hidden="true" />
            <span>HTML</span>
          </button>

          <button
            type="button"
            data-testid="preview-fullscreen-btn"
            onClick={() => setIsFullscreen((prev) => !prev)}
            title={isFullscreen ? 'تصغير المعاينة' : 'ملء الشاشة'}
            className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 transition-colors hover:bg-slate-700 whitespace-nowrap"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3 w-3" aria-hidden="true" />
            ) : (
              <Maximize2 className="h-3 w-3" aria-hidden="true" />
            )}
            <span>{isFullscreen ? 'تصغير' : 'تكبير'}</span>
          </button>
        </div>
      </div>

      {/* Sandboxed Live Preview */}
      <div
        className={
          isFullscreen
            ? 'flex-1 overflow-hidden bg-white'
            : 'relative h-[340px] sm:h-[400px] w-full bg-white'
        }
      >
        <iframe
          key={`${app.id}-${iframeKey}`}
          ref={iframeRef}
          data-testid="preview-iframe"
          title={app.title}
          sandbox="allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads"
          srcDoc={wrappedHtml}
          className="h-full w-full border-0 bg-white"
        />
      </div>

      {/* Quick Commands & Description Footer (no mini-chat input inside preview) */}
      {(app.description || Boolean(app.quickCommands?.length)) && (
        <div
          className={`space-y-2 border-t px-3 py-2.5 text-xs ${
            isFullscreen
              ? 'border-slate-800 bg-slate-900 text-slate-200 rounded-b-xl'
              : 'border-slate-200 bg-slate-50 text-slate-700'
          }`}
        >
          {app.description && (
            <p className="text-[11px] opacity-80">{app.description}</p>
          )}

          {Boolean(app.quickCommands?.length) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {app.quickCommands?.map((qc, idx) => (
                <button
                  key={`${qc.label}-${idx}`}
                  type="button"
                  data-testid={`preview-quick-cmd-${idx}`}
                  onClick={() => handleQuickCommandClick(qc)}
                  className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-teal-600/40 bg-teal-700/10 px-2.5 py-1 text-[11px] font-medium text-teal-800 transition-colors hover:bg-teal-700 hover:text-white dark:text-teal-300 whitespace-nowrap"
                >
                  <span>{qc.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface GeneratedDataCardProps {
  dataset: GeneratedDataItem;
  onUpdateDataset?: (artifactId: string, updated: GeneratedDataItem) => void;
}

export function GeneratedDataCard({
  dataset,
  onUpdateDataset,
}: GeneratedDataCardProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortAsc, setSortAsc] = useState(true);

  const summary = useMemo(
    () => computeDatasetSummary(dataset.columns, dataset.rows),
    [dataset.columns, dataset.rows]
  );

  const chartSpec = dataset.chartConfig ?? summary.suggestedChart;

  const filteredIndexedRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const withIndices = dataset.rows.map((row, originalIndex) => ({
      row,
      originalIndex,
    }));

    const filtered = q
      ? withIndices.filter(({ row }) =>
          dataset.columns.some((col) =>
            String(row[col] ?? '')
              .toLowerCase()
              .includes(q)
          )
        )
      : withIndices;

    if (!sortCol) return filtered;

    return [...filtered].sort((a, b) => {
      const av = a.row[sortCol];
      const bv = b.row[sortCol];
      const an = typeof av === 'number' ? av : Number(av);
      const bn = typeof bv === 'number' ? bv : Number(bv);
      if (Number.isFinite(an) && Number.isFinite(bn)) {
        return sortAsc ? an - bn : bn - an;
      }
      return sortAsc
        ? String(av ?? '').localeCompare(String(bv ?? ''), 'ar')
        : String(bv ?? '').localeCompare(String(av ?? ''), 'ar');
    });
  }, [dataset.columns, dataset.rows, searchQuery, sortCol, sortAsc]);

  const handleSortToggle = (col: string) => {
    if (sortCol === col) {
      setSortAsc((prev) => !prev);
    } else {
      setSortCol(col);
      setSortAsc(true);
    }
  };

  const handleCellChange = (
    originalIndex: number,
    col: string,
    rawVal: string
  ) => {
    if (!onUpdateDataset) return;
    let parsed: DataCellValue = rawVal;
    const trimmed = rawVal.trim();
    if (trimmed !== '' && /^-?\d+(\.\d+)?$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isFinite(num)) parsed = num;
    }
    const nextRows = dataset.rows.map((r, idx) =>
      idx === originalIndex ? { ...r, [col]: parsed } : r
    );
    onUpdateDataset(dataset.artifactId, {
      ...dataset,
      rows: nextRows,
      updatedAt: Date.now(),
    });
  };

  const handleAddRow = () => {
    if (!onUpdateDataset) return;
    const emptyRow: Record<string, DataCellValue> = {};
    for (const col of dataset.columns) {
      emptyRow[col] = '';
    }
    onUpdateDataset(dataset.artifactId, {
      ...dataset,
      rows: [...dataset.rows, emptyRow],
      updatedAt: Date.now(),
    });
  };

  const handleDeleteRow = (originalIndex: number) => {
    if (!onUpdateDataset) return;
    onUpdateDataset(dataset.artifactId, {
      ...dataset,
      rows: dataset.rows.filter((_, idx) => idx !== originalIndex),
      updatedAt: Date.now(),
    });
  };

  const handleExportCsv = () => {
    const csv = serializeDatasetToCsv(dataset.columns, dataset.rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    triggerBlobDownload(
      blob,
      ensureFilenameWithExtension(dataset.title || dataset.artifactId, 'csv')
    );
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(dataset.rows, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    triggerBlobDownload(
      blob,
      ensureFilenameWithExtension(dataset.title || dataset.artifactId, 'json')
    );
  };

  const chartItems = useMemo(() => {
    if (!chartSpec) return [];
    const items = dataset.rows
      .slice(0, 12)
      .map((row) => {
        const label = String(row[chartSpec.labelKey] ?? '').slice(0, 16) || '—';
        const rawNum = row[chartSpec.valueKey];
        const value =
          typeof rawNum === 'number'
            ? rawNum
            : Number(String(rawNum ?? '').trim());
        return { label, value: Number.isFinite(value) ? value : 0 };
      });
    const maxVal = Math.max(1, ...items.map((i) => Math.abs(i.value)));
    return items.map((item) => ({
      ...item,
      pct: Math.max(4, Math.round((Math.abs(item.value) / maxVal) * 100)),
    }));
  }, [chartSpec, dataset.rows]);

  return (
    <div
      data-testid="generated-data-card"
      data-artifact-id={dataset.artifactId}
      className="overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-800 shadow-xs"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-900 px-3 py-2 text-xs text-white">
        <div className="flex items-center gap-2 min-w-0">
          <BarChart3 className="h-4 w-4 shrink-0 text-teal-400" aria-hidden="true" />
          <span className="truncate font-semibold">{dataset.title}</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="export-data-csv-btn"
            onClick={handleExportCsv}
            className="inline-flex min-h-[28px] items-center gap-1 rounded-md bg-teal-700 px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-teal-600 whitespace-nowrap"
          >
            <Download className="h-3 w-3" aria-hidden="true" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:bg-slate-700 whitespace-nowrap"
          >
            <span>JSON</span>
          </button>
        </div>
      </div>

      <div className="space-y-3 p-3">
        {dataset.summary && (
          <p className="text-xs leading-relaxed text-slate-600">
            {dataset.summary}
          </p>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2">
            <p className="text-[10px] text-slate-500">الصفوف</p>
            <p className="text-sm font-bold text-slate-900 font-mono-tabular">
              {summary.rowCount}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2">
            <p className="text-[10px] text-slate-500">الأعمدة</p>
            <p className="text-sm font-bold text-slate-900 font-mono-tabular">
              {summary.columnCount}
            </p>
          </div>
          {summary.numericStats.slice(0, 2).map((stat) => (
            <div
              key={stat.column}
              className="rounded-lg border border-slate-200 bg-teal-50/50 px-2.5 py-2"
            >
              <p className="truncate text-[10px] text-teal-800">
                مجموع {stat.column}
              </p>
              <p className="text-sm font-bold text-teal-900 font-mono-tabular">
                {stat.sum}
              </p>
              <p className="text-[10px] text-teal-700 font-mono-tabular">
                متوسط: {stat.avg}
              </p>
            </div>
          ))}
        </div>

        {/* Insights */}
        {dataset.insights && dataset.insights.length > 0 && (
          <ul className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
            {dataset.insights.map((ins, i) => (
              <li key={i}>• {ins}</li>
            ))}
          </ul>
        )}

        {/* Simple Responsive Bar Chart */}
        {chartItems.length > 0 && chartSpec && (
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
            <p className="mb-2 text-[11px] font-semibold text-slate-700">
              {dataset.chartConfig?.title || `${chartSpec.valueKey} حسب ${chartSpec.labelKey}`}
            </p>
            <div className="space-y-1.5">
              {chartItems.map((item, idx) => (
                <div key={idx} className="flex items-center gap-2 text-[11px]">
                  <span className="w-24 shrink-0 truncate text-right text-slate-600">
                    {item.label}
                  </span>
                  <div className="h-4 flex-1 overflow-hidden rounded bg-slate-200">
                    <div
                      className="h-full rounded bg-teal-700 transition-all"
                      style={{ width: `${item.pct}%` }}
                    />
                  </div>
                  <span className="w-12 shrink-0 text-left font-mono-tabular font-medium text-slate-800">
                    {item.value}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Search & Add Row Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[160px]">
            <Search
              className="pointer-events-none absolute right-2.5 top-2 h-3.5 w-3.5 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث داخل الجدول..."
              className="w-full rounded-lg border border-slate-300 bg-white pr-8 pl-2.5 py-1.5 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>

          {onUpdateDataset && (
            <button
              type="button"
              data-testid="add-data-row-btn"
              onClick={handleAddRow}
              className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-teal-700/40 bg-teal-50 px-2.5 py-1 text-[11px] font-medium text-teal-800 transition-colors hover:bg-teal-100 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>إضافة صف</span>
            </button>
          )}
        </div>

        {/* Editable Data Table */}
        <div className="max-h-64 overflow-auto rounded-lg border border-slate-200">
          <table className="w-full border-collapse text-right text-xs">
            <thead className="sticky top-0 bg-slate-100 text-[11px] text-slate-700">
              <tr>
                {dataset.columns.map((col) => (
                  <th
                    key={col}
                    className="border-b border-slate-200 px-2.5 py-2 font-semibold whitespace-nowrap"
                  >
                    <button
                      type="button"
                      onClick={() => handleSortToggle(col)}
                      className="inline-flex items-center gap-1 hover:text-teal-700"
                    >
                      <span>{col}</span>
                      {sortCol === col && (
                        <span className="text-[10px]">
                          {sortAsc ? '▲' : '▼'}
                        </span>
                      )}
                    </button>
                  </th>
                ))}
                {onUpdateDataset && (
                  <th className="w-10 border-b border-slate-200 px-2 py-2 text-center">
                    حذف
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {filteredIndexedRows.map(({ row, originalIndex }) => (
                <tr key={originalIndex} className="hover:bg-slate-50/70">
                  {dataset.columns.map((col) => (
                    <td key={col} className="px-1.5 py-1">
                      {onUpdateDataset ? (
                        <input
                          type="text"
                          data-testid={`data-cell-${originalIndex}-${col}`}
                          value={
                            row[col] === null || row[col] === undefined
                              ? ''
                              : String(row[col])
                          }
                          onChange={(e) =>
                            handleCellChange(originalIndex, col, e.target.value)
                          }
                          className="w-full min-w-[75px] rounded border border-transparent bg-transparent px-1.5 py-1 text-xs text-slate-800 focus:border-teal-600 focus:bg-white focus:outline-none"
                        />
                      ) : (
                        <span className="px-1.5 py-1 text-slate-800">
                          {row[col] === null || row[col] === undefined
                            ? ''
                            : String(row[col])}
                        </span>
                      )}
                    </td>
                  ))}
                  {onUpdateDataset && (
                    <td className="px-1.5 py-1 text-center">
                      <button
                        type="button"
                        onClick={() => handleDeleteRow(originalIndex)}
                        aria-label="حذف الصف"
                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
              {filteredIndexedRows.length === 0 && (
                <tr>
                  <td
                    colSpan={dataset.columns.length + (onUpdateDataset ? 1 : 0)}
                    className="py-4 text-center text-xs text-slate-400"
                  >
                    لا توجد صفوف مطابقة.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

      </div>
    </div>
  );
}
