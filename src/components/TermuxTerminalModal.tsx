import { useEffect, useRef, useState } from 'react';
import {
  Clipboard,
  Download,
  FolderOpen,
  Minus,
  Plus,
  Save,
  Square,
  Terminal,
  X,
} from 'lucide-react';

interface TermuxTerminalModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialCommand?: string | null;
  onInitialCommandConsumed?: () => void;
}

interface TermuxLine {
  id: string;
  kind: 'prompt' | 'stdout' | 'stderr' | 'system';
  text: string;
  cwd?: string;
}

interface TermuxSession {
  id: string;
  label: string;
  cwdDisplay: string;
  lines: TermuxLine[];
  history: string[];
  historyIndex: number;
  running: boolean;
}

interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
}

function makeSession(index: number): TermuxSession {
  return {
    id: `s${index}_${Date.now().toString(36)}`,
    label: `${index}`,
    cwdDisplay: '~',
    lines: [
      {
        id: `boot-${Date.now()}-${index}`,
        kind: 'system',
        text: 'Welcome to Nawa Termux!\nReal bash workspace (~): python3, node, git, curl, gcc, ffmpeg, ffprobe\nCommands: termux-info · pkg list-installed · nano file.py · ls · clear',
      },
    ],
    history: [],
    historyIndex: -1,
    running: false,
  };
}

const ANSI_COLORS: Record<number, string> = {
  30: '#64748b',
  31: '#f87171',
  32: '#4ade80',
  33: '#facc15',
  34: '#60a5fa',
  35: '#c084fc',
  36: '#22d3ee',
  37: '#e2e8f0',
  90: '#94a3b8',
  91: '#fca5a5',
  92: '#86efac',
  93: '#fde047',
  94: '#93c5fd',
  95: '#d8b4fe',
  96: '#67e8f9',
  97: '#ffffff',
};

function renderAnsiText(input: string, defaultColor: string) {
  const parts: Array<{ text: string; color: string; bold: boolean }> = [];
  const regex = /\x1b\[([0-9;]*)m/g;
  let lastIndex = 0;
  let color = defaultColor;
  let bold = false;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ text: input.slice(lastIndex, match.index), color, bold });
    }
    const codes = (match[1] || '0').split(';').map(Number);
    for (const code of codes) {
      if (code === 0) {
        color = defaultColor;
        bold = false;
      } else if (code === 1) {
        bold = true;
      } else if (ANSI_COLORS[code]) {
        color = ANSI_COLORS[code];
      }
    }
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < input.length) {
    parts.push({ text: input.slice(lastIndex), color, bold });
  }
  return parts.map((p, i) => (
    <span key={i} style={{ color: p.color, fontWeight: p.bold ? 700 : 400 }}>
      {p.text}
    </span>
  ));
}

export function TermuxTerminalModal({
  isOpen,
  onClose,
  initialCommand,
  onInitialCommandConsumed,
}: TermuxTerminalModalProps) {
  const [sessions, setSessions] = useState<TermuxSession[]>(() => [makeSession(1)]);
  const [activeId, setActiveId] = useState<string>('');
  const [input, setInput] = useState('');
  const [ctrlActive, setCtrlActive] = useState(false);
  const [altActive, setAltActive] = useState(false);
  const [fontSize, setFontSize] = useState(13);
  const [showFiles, setShowFiles] = useState(false);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [editorFile, setEditorFile] = useState<{ path: string; displayPath: string; content: string } | null>(null);
  const [savingFile, setSavingFile] = useState(false);

  const outputEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const consumedCmdRef = useRef<string | null>(null);

  const activeSession = sessions.find((s) => s.id === activeId) || sessions[0];

  useEffect(() => {
    if (!activeId && sessions[0]) {
      setActiveId(sessions[0].id);
    }
  }, [activeId, sessions]);

  useEffect(() => {
    if (isOpen) {
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [isOpen, activeSession?.id]);

  useEffect(() => {
    outputEndRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [activeSession?.lines.length, activeSession?.running]);

  const loadFiles = async () => {
    try {
      const res = await fetch('/api/termux/files');
      if (!res.ok) return;
      const data = (await res.json()) as { entries?: FileEntry[] };
      setFiles(data.entries ?? []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (isOpen && showFiles) {
      void loadFiles();
    }
  }, [isOpen, showFiles]);

  const runCommand = async (rawCmd: string, targetSessionId?: string) => {
    const cmd = rawCmd.trim();
    const sessId = targetSessionId || activeSession?.id;
    if (!sessId) return;

    if (cmd === 'clear') {
      setSessions((prev) =>
        prev.map((s) => (s.id === sessId ? { ...s, lines: [] } : s))
      );
      setInput('');
      return;
    }

    if (cmd === 'exit' && sessions.length > 1) {
      const remaining = sessions.filter((s) => s.id !== sessId);
      setSessions(remaining);
      setActiveId(remaining[0].id);
      setInput('');
      return;
    }

    const currentSess = sessions.find((s) => s.id === sessId);
    const promptCwd = currentSess?.cwdDisplay || '~';
    const lineId = `ln_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    setSessions((prev) =>
      prev.map((s) =>
        s.id === sessId
          ? {
              ...s,
              running: Boolean(cmd),
              lines: [
                ...s.lines.slice(-400),
                { id: lineId, kind: 'prompt', text: cmd, cwd: promptCwd },
              ],
              history: cmd ? [cmd, ...s.history.filter((h) => h !== cmd)].slice(0, 80) : s.history,
              historyIndex: -1,
            }
          : s
      )
    );
    setInput('');
    if (!cmd) return;

    try {
      const res = await fetch('/api/termux/exec', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: cmd, sessionId: sessId }),
      });
      const data = (await res.json()) as {
        stdout?: string;
        stderr?: string;
        exitCode?: number;
        cwdDisplay?: string;
        openFile?: { path: string; displayPath: string; content: string };
        error?: string;
      };

      if (data.openFile) {
        setEditorFile(data.openFile);
      }

      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sessId) return s;
          const nextLines = [...s.lines];
          if (data.stdout) {
            nextLines.push({ id: `${lineId}_out`, kind: 'stdout', text: data.stdout });
          }
          if (data.stderr) {
            nextLines.push({ id: `${lineId}_err`, kind: 'stderr', text: data.stderr });
          }
          if (data.error) {
            nextLines.push({ id: `${lineId}_apier`, kind: 'stderr', text: `${data.error}\n` });
          }
          return {
            ...s,
            running: false,
            cwdDisplay: data.cwdDisplay || s.cwdDisplay,
            lines: nextLines.slice(-400),
          };
        })
      );
      if (showFiles) void loadFiles();
    } catch (err) {
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessId
            ? {
                ...s,
                running: false,
                lines: [
                  ...s.lines,
                  {
                    id: `${lineId}_net`,
                    kind: 'stderr',
                    text: `${err instanceof Error ? err.message : 'Connection error'}\n`,
                  },
                ],
              }
            : s
        )
      );
    }
  };

  useEffect(() => {
    if (isOpen && initialCommand && initialCommand !== consumedCmdRef.current && activeSession?.id) {
      consumedCmdRef.current = initialCommand;
      void runCommand(initialCommand, activeSession.id);
      onInitialCommandConsumed?.();
    }
    if (!initialCommand) {
      consumedCmdRef.current = null;
    }
  }, [isOpen, initialCommand, activeSession?.id]);

  if (!isOpen) return null;

  const handleKill = async () => {
    if (!activeSession) return;
    await fetch('/api/termux/kill', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: activeSession.id }),
    }).catch(() => {});
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!activeSession) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!activeSession.running) {
        void runCommand(input);
      }
      setCtrlActive(false);
      setAltActive(false);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const nextIdx = Math.min(activeSession.history.length - 1, activeSession.historyIndex + 1);
      if (nextIdx >= 0 && activeSession.history[nextIdx] !== undefined) {
        setInput(activeSession.history[nextIdx]);
        setSessions((prev) =>
          prev.map((s) => (s.id === activeSession.id ? { ...s, historyIndex: nextIdx } : s))
        );
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIdx = activeSession.historyIndex - 1;
      if (nextIdx < 0) {
        setInput('');
        setSessions((prev) =>
          prev.map((s) => (s.id === activeSession.id ? { ...s, historyIndex: -1 } : s))
        );
      } else {
        setInput(activeSession.history[nextIdx] || '');
        setSessions((prev) =>
          prev.map((s) => (s.id === activeSession.id ? { ...s, historyIndex: nextIdx } : s))
        );
      }
      return;
    }
    if ((e.ctrlKey || ctrlActive) && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      if (activeSession.running) {
        void handleKill();
      } else {
        setInput('');
      }
      setCtrlActive(false);
      return;
    }
    if ((e.ctrlKey || ctrlActive) && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      void runCommand('clear');
      setCtrlActive(false);
    }
  };

  const pressExtraKey = (key: string) => {
    inputRef.current?.focus();
    if (key === 'CTRL') {
      setCtrlActive((v) => !v);
      return;
    }
    if (key === 'ALT') {
      setAltActive((v) => !v);
      return;
    }
    if (key === 'ESC') {
      setCtrlActive(false);
      setAltActive(false);
      if (editorFile) setEditorFile(null);
      return;
    }
    if (key === '↑' && activeSession) {
      const nextIdx = Math.min(activeSession.history.length - 1, activeSession.historyIndex + 1);
      if (nextIdx >= 0 && activeSession.history[nextIdx] !== undefined) {
        setInput(activeSession.history[nextIdx]);
        setSessions((prev) =>
          prev.map((s) => (s.id === activeSession.id ? { ...s, historyIndex: nextIdx } : s))
        );
      }
      return;
    }
    if (key === '↓' && activeSession) {
      const nextIdx = activeSession.historyIndex - 1;
      setInput(nextIdx >= 0 ? activeSession.history[nextIdx] || '' : '');
      setSessions((prev) =>
        prev.map((s) => (s.id === activeSession.id ? { ...s, historyIndex: Math.max(-1, nextIdx) } : s))
      );
      return;
    }
    if (key === 'HOME') {
      inputRef.current?.setSelectionRange(0, 0);
      return;
    }
    if (key === 'END') {
      const len = input.length;
      inputRef.current?.setSelectionRange(len, len);
      return;
    }
    if (key === 'TAB') {
      setInput((prev) => prev + '  ');
      return;
    }
    if (key === 'PGUP') {
      const el = outputEndRef.current?.parentElement;
      if (el) el.scrollTop -= 240;
      return;
    }
    if (key === 'PGDN') {
      const el = outputEndRef.current?.parentElement;
      if (el) el.scrollTop += 240;
      return;
    }
    if (key === '←' || key === '→') {
      const el = inputRef.current;
      if (el) {
        const pos = el.selectionStart ?? input.length;
        const nextPos = key === '←' ? Math.max(0, pos - 1) : Math.min(input.length, pos + 1);
        el.setSelectionRange(nextPos, nextPos);
      }
      return;
    }
    setInput((prev) => prev + key);
  };

  const handleSaveEditorFile = async () => {
    if (!editorFile) return;
    setSavingFile(true);
    try {
      const res = await fetch('/api/termux/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: editorFile.path, content: editorFile.content }),
      });
      if (res.ok) {
        setSessions((prev) =>
          prev.map((s) =>
            s.id === activeSession?.id
              ? {
                  ...s,
                  lines: [
                    ...s.lines,
                    { id: `sv_${Date.now()}`, kind: 'system', text: `[saved ${editorFile.displayPath}]` },
                  ],
                }
              : s
          )
        );
        setEditorFile(null);
        if (showFiles) void loadFiles();
      }
    } finally {
      setSavingFile(false);
    }
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setInput((prev) => prev + text);
    } catch {
      inputRef.current?.focus();
    }
  };

  const handleCopyAll = () => {
    if (!activeSession) return;
    const text = activeSession.lines
      .map((l) => (l.kind === 'prompt' ? `${l.cwd || '~'} $ ${l.text}` : l.text))
      .join('\n');
    void navigator.clipboard?.writeText(text);
  };

  const extraKeyRows = [
    ['ESC', '/', '-', 'HOME', '↑', 'END', 'PGUP'],
    ['TAB', 'CTRL', 'ALT', '←', '↓', '→', 'PGDN'],
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-1 sm:p-3"
      role="dialog"
      aria-modal="true"
      aria-label="Termux Terminal"
      data-testid="termux-modal"
      dir="ltr"
    >
      <div className="flex h-[94dvh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-zinc-800 bg-black text-zinc-100 shadow-2xl font-mono">
        {/* Session tabs bar */}
        <div className="flex items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-950 px-2 py-1.5">
          <div className="flex items-center gap-1 overflow-x-auto">
            <Terminal className="mr-1 h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
            {sessions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveId(s.id)}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-semibold ${
                  s.id === activeSession?.id
                    ? 'bg-zinc-800 text-emerald-300'
                    : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
                }`}
              >
                <span>[{s.label}]</span>
                <span className="max-w-[72px] truncate text-[10px] opacity-80">{s.cwdDisplay}</span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                const next = makeSession(sessions.length + 1);
                setSessions((prev) => [...prev, next]);
                setActiveId(next.id);
              }}
              className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              title="New session"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setFontSize((f) => Math.max(10, f - 1))}
              className="rounded px-1.5 py-1 text-[11px] text-zinc-400 hover:bg-zinc-800 hover:text-white"
              title="Smaller font"
            >
              <Minus className="h-3 w-3 inline" />A
            </button>
            <button
              type="button"
              onClick={() => setFontSize((f) => Math.min(22, f + 1))}
              className="rounded px-1.5 py-1 text-[11px] text-zinc-400 hover:bg-zinc-800 hover:text-white"
              title="Larger font"
            >
              <Plus className="h-3 w-3 inline" />A
            </button>
            <button
              type="button"
              onClick={handleCopyAll}
              className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              title="Copy output"
            >
              <Clipboard className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setShowFiles((v) => !v)}
              className={`rounded p-1.5 ${showFiles ? 'bg-zinc-800 text-emerald-300' : 'text-zinc-400 hover:bg-zinc-800 hover:text-white'}`}
              title="Home files (~)"
            >
              <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            {activeSession?.running && (
              <button
                type="button"
                onClick={() => void handleKill()}
                className="rounded bg-red-900/70 px-2 py-1 text-[11px] text-red-200 hover:bg-red-800"
                title="Stop running command (Ctrl+C)"
              >
                <Square className="h-3 w-3 inline mr-1" />^C
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Termux"
              data-testid="close-termux-btn"
              className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Main area */}
        <div className="relative flex flex-1 min-h-0">
          {/* Terminal viewport */}
          <div
            className="flex-1 overflow-y-auto bg-black p-3 leading-relaxed select-text"
            style={{ fontSize: `${fontSize}px` }}
            onClick={() => {
              if (!editorFile) inputRef.current?.focus();
            }}
            data-testid="termux-output"
          >
            {activeSession?.lines.map((line) => (
              <div key={line.id} className="whitespace-pre-wrap break-words">
                {line.kind === 'prompt' ? (
                  <div>
                    <span className="text-emerald-400 font-semibold">{line.cwd || '~'}</span>{' '}
                    <span className="text-cyan-400 font-bold">$</span>{' '}
                    <span className="text-white">{line.text}</span>
                  </div>
                ) : line.kind === 'stderr' ? (
                  <div className="text-red-400">{renderAnsiText(line.text, '#f87171')}</div>
                ) : line.kind === 'system' ? (
                  <div className="text-zinc-400">{line.text}</div>
                ) : (
                  <div>{renderAnsiText(line.text, '#e4e4e7')}</div>
                )}
              </div>
            ))}

            {/* Active prompt line */}
            <div className="mt-1 flex items-center gap-1.5">
              <span className="text-emerald-400 font-semibold shrink-0">
                {activeSession?.cwdDisplay || '~'}
              </span>
              <span className="text-cyan-400 font-bold shrink-0">$</span>
              <input
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                autoCapitalize="off"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                disabled={activeSession?.running}
                data-testid="termux-input"
                placeholder={activeSession?.running ? 'running...' : ''}
                className="w-full bg-transparent text-white outline-none caret-emerald-400"
                style={{ fontSize: `${fontSize}px` }}
              />
            </div>
            <div ref={outputEndRef} />
          </div>

          {/* Optional home files sidebar */}
          {showFiles && (
            <div className="w-60 shrink-0 overflow-y-auto border-l border-zinc-800 bg-zinc-950 p-2 text-xs">
              <div className="mb-2 flex items-center justify-between text-zinc-400">
                <span className="font-semibold">~ (Home)</span>
                <button type="button" onClick={() => void loadFiles()} className="text-[11px] hover:text-white">
                  refresh
                </button>
              </div>
              {files.length === 0 ? (
                <p className="text-zinc-500 text-[11px]">(empty directory)</p>
              ) : (
                <ul className="space-y-1">
                  {files.map((f) => (
                    <li key={f.path} className="flex items-center justify-between gap-1 rounded px-1.5 py-1 hover:bg-zinc-900">
                      <button
                        type="button"
                        onClick={async () => {
                          if (f.isDirectory) {
                            void runCommand(`cd "${f.path}" && ls -la`);
                            return;
                          }
                          const res = await fetch(`/api/termux/file?path=${encodeURIComponent(f.path)}`);
                          if (res.ok) {
                            const d = (await res.json()) as { path: string; displayPath: string; content: string };
                            setEditorFile(d);
                          }
                        }}
                        className={`truncate text-left flex-1 ${f.isDirectory ? 'text-cyan-400 font-semibold' : 'text-zinc-200'}`}
                      >
                        {f.name}{f.isDirectory ? '/' : ''}
                      </button>
                      {!f.isDirectory && (
                        <a
                          href={`/api/termux/download?path=${encodeURIComponent(f.path)}`}
                          className="text-zinc-400 hover:text-emerald-400 shrink-0"
                          title="Download file"
                        >
                          <Download className="h-3 w-3" />
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Inline nano-style editor overlay */}
          {editorFile && (
            <div className="absolute inset-0 z-10 flex flex-col bg-zinc-950">
              <div className="flex items-center justify-between bg-zinc-200 px-3 py-1 text-xs font-bold text-black">
                <span>GNU nano — {editorFile.displayPath}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSaveEditorFile()}
                    disabled={savingFile}
                    className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-0.5 text-white hover:bg-emerald-800"
                  >
                    <Save className="h-3 w-3" /> Save
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditorFile(null)}
                    className="rounded bg-zinc-800 px-2.5 py-0.5 text-white hover:bg-zinc-700"
                  >
                    Exit
                  </button>
                </div>
              </div>
              <textarea
                value={editorFile.content}
                onChange={(e) => setEditorFile({ ...editorFile, content: e.target.value })}
                spellCheck={false}
                className="flex-1 w-full resize-none bg-black p-3 font-mono text-xs text-zinc-100 outline-none"
              />
            </div>
          )}
        </div>

        {/* Authentic Termux extra-keys toolbar */}
        <div className="border-t border-zinc-800 bg-zinc-950 px-1.5 py-1.5 select-none">
          <div className="flex flex-col gap-1">
            {extraKeyRows.map((row, rowIdx) => (
              <div key={rowIdx} className="grid grid-cols-7 gap-1">
                {row.map((key) => {
                  const isModActive = (key === 'CTRL' && ctrlActive) || (key === 'ALT' && altActive);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => pressExtraKey(key)}
                      className={`rounded py-1.5 text-[11px] font-bold transition-colors ${
                        isModActive
                          ? 'bg-emerald-600 text-black'
                          : 'bg-zinc-900 text-zinc-200 active:bg-zinc-700 hover:bg-zinc-800'
                      }`}
                    >
                      {key}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="mt-1 flex items-center justify-between px-1 text-[10px] text-zinc-500">
            <span>isolated ~/ workspace · real bash</span>
            <button
              type="button"
              onClick={() => void handlePaste()}
              className="text-zinc-400 hover:text-white"
            >
              PASTE
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
