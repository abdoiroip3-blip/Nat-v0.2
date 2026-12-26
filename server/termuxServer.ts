import type { Express, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { sendWebPushToAll } from './pushServer.ts';
import { isRestrictedNetworkHost, sanitizeExternalUrl } from '../src/utils/urlSafety.ts';

const TERMUX_HOME = path.resolve(process.cwd(), 'data', 'termux-home');
const TERMUX_JOBS_DIR = path.resolve(TERMUX_HOME, '.nawa_jobs');
const NAWA_EXTENSIONS_DIR = path.resolve(process.cwd(), 'data', 'nawa-extensions');
const ALLOWED_EXTENSION_FILE_RE = /^[a-zA-Z0-9_-]{1,64}\.(css|js|html|json|sh|py|txt|md)$/i;
const MAX_OUTPUT_BYTES = 256 * 1024;
const DEFAULT_EXEC_TIMEOUT_MS = 60_000;
const MAX_EXEC_TIMEOUT_MS = 120_000;
const MAX_FILE_READ_BYTES = 1024 * 1024;
const MAX_FILE_WRITE_BYTES = 4 * 1024 * 1024;

const sessionCwds = new Map<string, string>();
const runningProcesses = new Map<string, ChildProcess>();

export interface TermuxBgJob {
  id: string;
  command: string;
  pid: number;
  status: 'running' | 'completed' | 'failed' | 'killed';
  startedAt: number;
  finishedAt?: number;
  exitCode?: number | null;
  logPath: string;
}

const bgJobs = new Map<string, TermuxBgJob>();

function ensureTermuxHome(): void {
  fs.mkdirSync(TERMUX_HOME, { recursive: true });
  fs.mkdirSync(TERMUX_JOBS_DIR, { recursive: true });
  fs.mkdirSync(path.join(TERMUX_HOME, '.local', 'bin'), { recursive: true });
  // Ensure basic ~/.bashrc exists for persistent aliases/exports
  const bashrc = path.join(TERMUX_HOME, '.bashrc');
  if (!fs.existsSync(bashrc)) {
    fs.writeFileSync(
      bashrc,
      'export PATH="$HOME/.local/bin:$HOME/node_modules/.bin:$PATH"\nalias ll="ls -lah"\nalias la="ls -A"\n',
      'utf8'
    );
  }
}

function sanitizeSessionId(raw: unknown): string {
  if (typeof raw !== 'string') return 'default';
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  return cleaned || 'default';
}

function isInsideHome(candidate: string): boolean {
  const resolved = path.resolve(candidate);
  return resolved === TERMUX_HOME || resolved.startsWith(TERMUX_HOME + path.sep);
}

function resolveHomePath(relativeOrAbs: string, baseCwd = TERMUX_HOME): string | null {
  const raw = (relativeOrAbs || '').trim();
  if (!raw || raw === '~' || raw === '$HOME') return TERMUX_HOME;
  let expanded = raw;
  if (raw.startsWith('~/')) {
    expanded = path.join(TERMUX_HOME, raw.slice(2));
  } else if (!path.isAbsolute(raw)) {
    expanded = path.resolve(baseCwd, raw);
  }
  const normalized = path.resolve(expanded);
  if (!isInsideHome(normalized)) return null;
  return normalized;
}

function displayHomePath(absPath: string): string {
  const resolved = path.resolve(absPath);
  if (resolved === TERMUX_HOME) return '~';
  if (resolved.startsWith(TERMUX_HOME + path.sep)) {
    return '~/' + resolved.slice(TERMUX_HOME.length + 1).replace(/\\/g, '/');
  }
  return '~';
}

function getSafeEnv(cwd: string): NodeJS.ProcessEnv {
  // Strictly scrub ALL server secrets (GEMINI_API_KEY, VAPID keys, tokens, credentials, etc.)
  const homeBin = path.join(TERMUX_HOME, '.local', 'bin');
  const nodeBin = path.join(TERMUX_HOME, 'node_modules', '.bin');
  const sysPath = process.env.PATH || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
  return {
    HOME: TERMUX_HOME,
    PWD: cwd,
    PATH: `${homeBin}:${nodeBin}:${sysPath}`,
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    LANG: process.env.LANG || 'C.UTF-8',
    LC_ALL: process.env.LC_ALL || 'C.UTF-8',
    USER: 'nawa',
    SHELL: '/bin/bash',
    TMPDIR: TERMUX_HOME,
    PREFIX: '/usr',
    PYTHONUSERBASE: path.join(TERMUX_HOME, '.local'),
    NPM_CONFIG_PREFIX: TERMUX_HOME,
    FORCE_COLOR: '1',
  };
}

export interface TermuxApiSignal {
  type: 'notification' | 'toast' | 'vibrate';
  title?: string;
  content?: string;
  ms?: number;
}

export interface TermuxExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  cwd: string;
  cwdDisplay: string;
  durationMs: number;
  truncated: boolean;
  timedOut: boolean;
  openFile?: { path: string; displayPath: string; content: string };
  signals?: TermuxApiSignal[];
  backgroundJob?: { id: string; pid: number; status: string; command: string };
}

export function startTermuxBackgroundJob(rawCommand: string, sessionIdRaw = 'nawa-bg'): TermuxBgJob {
  ensureTermuxHome();
  const sessionId = sanitizeSessionId(sessionIdRaw);
  const cwd = sessionCwds.get(sessionId) || TERMUX_HOME;
  const id = `txjob_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const logPath = path.join(TERMUX_JOBS_DIR, `${id}.log`);
  const outFd = fs.openSync(logPath, 'a');

  const wrapped = `[ -f "$HOME/.bashrc" ] && . "$HOME/.bashrc" 2>/dev/null\n${rawCommand}`;
  const proc = spawn('bash', ['-c', wrapped], {
    cwd,
    env: getSafeEnv(cwd),
    stdio: ['ignore', outFd, outFd],
    shell: false,
    detached: false,
  });

  const job: TermuxBgJob = {
    id,
    command: rawCommand.slice(0, 300),
    pid: proc.pid ?? 0,
    status: 'running',
    startedAt: Date.now(),
    logPath,
  };
  bgJobs.set(id, job);

  proc.on('close', (code) => {
    try { fs.closeSync(outFd); } catch { /* ignore */ }
    if (job.status === 'running') {
      job.status = code === 0 ? 'completed' : 'failed';
    }
    job.exitCode = code;
    job.finishedAt = Date.now();
  });

  proc.on('error', (err) => {
    try {
      fs.appendFileSync(logPath, `\n[error] ${err.message}\n`);
      fs.closeSync(outFd);
    } catch { /* ignore */ }
    job.status = 'failed';
    job.exitCode = 127;
    job.finishedAt = Date.now();
  });

  runningProcesses.set(id, proc);
  return job;
}

export function listTermuxBackgroundJobs(): Array<Omit<TermuxBgJob, 'logPath'> & { outputTail: string }> {
  ensureTermuxHome();
  return Array.from(bgJobs.values())
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, 20)
    .map((j) => {
      let outputTail = '';
      try {
        if (fs.existsSync(j.logPath)) {
          const content = fs.readFileSync(j.logPath, 'utf8');
          outputTail = content.slice(-2000);
        }
      } catch { /* ignore */ }
      return {
        id: j.id,
        command: j.command,
        pid: j.pid,
        status: j.status,
        startedAt: j.startedAt,
        finishedAt: j.finishedAt,
        exitCode: j.exitCode,
        outputTail,
      };
    });
}

export function executeTermuxCommand(
  rawCommand: string,
  sessionIdRaw = 'default',
  options?: { timeoutMs?: number }
): Promise<TermuxExecResult> {
  ensureTermuxHome();
  const sessionId = sanitizeSessionId(sessionIdRaw);
  const currentCwd = sessionCwds.get(sessionId);
  const cwd = currentCwd && isInsideHome(currentCwd) && fs.existsSync(currentCwd) ? currentCwd : TERMUX_HOME;
  sessionCwds.set(sessionId, cwd);

  const startedAt = Date.now();
  const trimmed = (rawCommand || '').trim();
  const timeoutMs = Math.max(
    2000,
    Math.min(MAX_EXEC_TIMEOUT_MS, options?.timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS)
  );

  // Built-in safe inline nano/edit helper
  const nanoMatch = trimmed.match(/^(?:nano|vi|vim|edit)\s+(.+)$/);
  if (nanoMatch) {
    const arg = nanoMatch[1].trim().replace(/^['"]|['"]$/g, '');
    const target = resolveHomePath(arg, cwd);
    if (!target) {
      return Promise.resolve({
        stdout: '',
        stderr: 'nano: access denied outside home directory (~)\n',
        exitCode: 1,
        cwd,
        cwdDisplay: displayHomePath(cwd),
        durationMs: 1,
        truncated: false,
        timedOut: false,
      });
    }
    let content = '';
    if (fs.existsSync(target) && fs.statSync(target).isFile()) {
      content = fs.readFileSync(target, 'utf8').slice(0, MAX_FILE_READ_BYTES);
    }
    const relPath = path.relative(TERMUX_HOME, target).replace(/\\/g, '/');
    return Promise.resolve({
      stdout: '',
      stderr: '',
      exitCode: 0,
      cwd,
      cwdDisplay: displayHomePath(cwd),
      durationMs: Date.now() - startedAt,
      truncated: false,
      timedOut: false,
      openFile: {
        path: relPath,
        displayPath: displayHomePath(target),
        content,
      },
    });
  }

  // Real Termux API: `termux-notification -t "Title" -c "Content"`
  const notifMatch = trimmed.match(/^termux-notification\b(.*)$/);
  if (notifMatch) {
    const argsStr = notifMatch[1] || '';
    const titleM = argsStr.match(/(?:-t|--title)\s+["']([^"']+)["']/) || argsStr.match(/(?:-t|--title)\s+(\S+)/);
    const contentM = argsStr.match(/(?:-c|--content)\s+["']([^"']+)["']/) || argsStr.match(/(?:-c|--content)\s+(\S+)/);
    const title = (titleM?.[1] || 'نواة').trim();
    const content = (contentM?.[1] || argsStr.trim() || 'تنبيه من نواة').trim();
    return sendWebPushToAll({ title, body: content, tag: `termux-${Date.now()}` })
      .then((pushRes) => ({
        stdout: `[termux-notification] Sent "${title}: ${content}" (push: ${pushRes.sent}/${pushRes.total})\n`,
        stderr: '',
        exitCode: 0,
        cwd,
        cwdDisplay: displayHomePath(cwd),
        durationMs: Date.now() - startedAt,
        truncated: false,
        timedOut: false,
        signals: [{ type: 'notification' as const, title, content }],
      }))
      .catch((err) => ({
        stdout: '',
        stderr: `termux-notification failed: ${err instanceof Error ? err.message : String(err)}\n`,
        exitCode: 1,
        cwd,
        cwdDisplay: displayHomePath(cwd),
        durationMs: Date.now() - startedAt,
        truncated: false,
        timedOut: false,
      }));
  }

  // Real Termux API: `termux-toast "message"`
  const toastMatch = trimmed.match(/^termux-toast\s+["']?(.+?)["']?$/);
  if (toastMatch) {
    const content = toastMatch[1].trim();
    return Promise.resolve({
      stdout: `[termux-toast] ${content}\n`,
      stderr: '',
      exitCode: 0,
      cwd,
      cwdDisplay: displayHomePath(cwd),
      durationMs: Date.now() - startedAt,
      truncated: false,
      timedOut: false,
      signals: [{ type: 'toast', content }],
    });
  }

  // Real Termux API: `termux-vibrate [-d ms]`
  const vibrateMatch = trimmed.match(/^termux-vibrate(?:\s+-d\s+(\d+))?$/);
  if (vibrateMatch) {
    const ms = Math.max(50, Math.min(2000, Number(vibrateMatch[1] || 200)));
    return Promise.resolve({
      stdout: `[termux-vibrate] ${ms}ms\n`,
      stderr: '',
      exitCode: 0,
      cwd,
      cwdDisplay: displayHomePath(cwd),
      durationMs: Date.now() - startedAt,
      truncated: false,
      timedOut: false,
      signals: [{ type: 'vibrate', ms }],
    });
  }

  // Real Termux API: `termux-jobs`
  if (trimmed === 'termux-jobs' || trimmed === 'jobs') {
    const jobs = listTermuxBackgroundJobs();
    const lines =
      jobs.length === 0
        ? 'No background jobs running.\n'
        : jobs.map((j) => `[${j.id}] (${j.status}) pid=${j.pid} :: ${j.command}`).join('\n') + '\n';
    return Promise.resolve({
      stdout: lines,
      stderr: '',
      exitCode: 0,
      cwd,
      cwdDisplay: displayHomePath(cwd),
      durationMs: Date.now() - startedAt,
      truncated: false,
      timedOut: false,
    });
  }

  // Handle pure "cd" cleanly with home confinement
  if (trimmed === 'cd' || /^cd\s+/.test(trimmed)) {
    const arg = trimmed === 'cd' ? '~' : trimmed.slice(2).trim().replace(/^['"]|['"]$/g, '');
    const resolved = arg === '-' ? TERMUX_HOME : resolveHomePath(arg, cwd);
    if (!resolved) {
      return Promise.resolve({
        stdout: '',
        stderr: `bash: cd: ${arg}: restricted to Termux home (~)\n`,
        exitCode: 1,
        cwd,
        cwdDisplay: displayHomePath(cwd),
        durationMs: 1,
        truncated: false,
        timedOut: false,
      });
    }
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      return Promise.resolve({
        stdout: '',
        stderr: `bash: cd: ${arg}: No such file or directory\n`,
        exitCode: 1,
        cwd,
        cwdDisplay: displayHomePath(cwd),
        durationMs: 1,
        truncated: false,
        timedOut: false,
      });
    }
    sessionCwds.set(sessionId, resolved);
    return Promise.resolve({
      stdout: '',
      stderr: '',
      exitCode: 0,
      cwd: resolved,
      cwdDisplay: displayHomePath(resolved),
      durationMs: Date.now() - startedAt,
      truncated: false,
      timedOut: false,
    });
  }

  // Rich Termux `pkg` & `termux-info` wrappers
  const marker = `__NAWA_PWD_${Date.now().toString(36)}__`;
  let scriptToRun = rawCommand;
  if (trimmed === 'termux-info') {
    scriptToRun = `echo "Nawa Termux Pro Environment"; uname -srm; echo "Home: $HOME"; echo "Disk: $(df -h "$HOME" 2>/dev/null | tail -n 1)"; echo "Node: $(node -v 2>/dev/null || echo missing)"; echo "Python: $(python3 --version 2>/dev/null || echo missing)"; echo "Pip: $(pip3 --version 2>/dev/null || echo missing)"; echo "FFmpeg: $(ffmpeg -version 2>/dev/null | head -n 1 || echo missing)"; echo "Git: $(git --version 2>/dev/null || echo missing)"; echo "Curl: $(curl --version 2>/dev/null | head -n 1 || echo missing)"; echo "SQLite: $(sqlite3 --version 2>/dev/null || echo missing)"`;
  } else if (/^pkg\s+(?:list-installed|list-all)/i.test(trimmed)) {
    scriptToRun = `for cmd in bash python3 pip3 node npm npx git curl wget tar unzip zip gcc g++ make perl ffmpeg ffprobe jq sqlite3 awk sed grep find xargs openssl; do command -v "$cmd" >/dev/null 2>&1 && echo "$cmd (installed: $(command -v $cmd))"; done`;
  } else if (/^pkg\s+search\s+/i.test(trimmed)) {
    const q = trimmed.replace(/^pkg\s+search\s+/i, '').trim().replace(/[^a-zA-Z0-9_.-]/g, '');
    scriptToRun = `for cmd in bash python3 pip3 node npm git curl wget tar unzip gcc g++ make perl ffmpeg ffprobe jq sqlite3 awk sed grep find openssl; do echo "$cmd" | grep -i "${q}" >/dev/null && command -v "$cmd" >/dev/null 2>&1 && echo "$cmd [installed]"; done; echo "Use pip3 install --user <pkg> or npm install <pkg> for extra libraries."`;
  } else if (/^pkg\s+info\s+/i.test(trimmed)) {
    const pkgName = trimmed.replace(/^pkg\s+info\s+/i, '').trim().replace(/[^a-zA-Z0-9_.-]/g, '');
    scriptToRun = `if command -v "${pkgName}" >/dev/null 2>&1; then echo "Package: ${pkgName}"; echo "Path: $(command -v ${pkgName})"; ${pkgName} --version 2>&1 | head -n 3; else echo "Package '${pkgName}' is not in base PATH. Try pip3 or npm."; fi`;
  } else if (/^pkg\s+(?:install|add)\s+/i.test(trimmed)) {
    const pkgArg = trimmed.replace(/^pkg\s+(?:install|add)\s+(?:-y\s+)?/i, '').trim().replace(/[^a-zA-Z0-9_.@=<>^~:/\s-]/g, '');
    if (/^python|^py-/i.test(pkgArg)) {
      scriptToRun = `pip3 install --user ${pkgArg}`;
    } else if (/^node-|^npm:/i.test(pkgArg)) {
      scriptToRun = `npm install ${pkgArg.replace(/^(?:node-|npm:)/i, '')}`;
    } else {
      return Promise.resolve({
        stdout: `\x1b[33m[termux]\x1b[0m Base system binaries (python3, node, bash, git, curl, tar, unzip, gcc, g++, make, perl, ffmpeg, ffprobe, jq, openssl) are ready.\nTo install \x1b[36m${pkgArg}\x1b[0m:\n  • Python library: \x1b[36mpip3 install --user ${pkgArg}\x1b[0m\n  • Node package:   \x1b[36mnpm install ${pkgArg}\x1b[0m\n`,
        stderr: '',
        exitCode: 0,
        cwd,
        cwdDisplay: displayHomePath(cwd),
        durationMs: Date.now() - startedAt,
        truncated: false,
        timedOut: false,
      });
    }
  } else if (/^pkg\s+(?:update|upgrade)\b/i.test(trimmed)) {
    return Promise.resolve({
      stdout: '\x1b[32m[termux]\x1b[0m All base runtime toolchains are up to date.\n',
      stderr: '',
      exitCode: 0,
      cwd,
      cwdDisplay: displayHomePath(cwd),
      durationMs: Date.now() - startedAt,
      truncated: false,
      timedOut: false,
    });
  }

  // Source ~/.bashrc for persistent aliases/exports & capture final cwd
  const wrapped = `[ -f "$HOME/.bashrc" ] && . "$HOME/.bashrc" 2>/dev/null\n${scriptToRun}\n__NAWA_RC=$?\nprintf "\\n${marker}%s\\n" "$PWD"\nexit $__NAWA_RC`;

  return new Promise((resolve) => {
    const proc = spawn('bash', ['-c', wrapped], {
      cwd,
      env: getSafeEnv(cwd),
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });
    runningProcesses.set(sessionId, proc);

    let stdout = '';
    let stderr = '';
    let truncated = false;
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }, timeoutMs);

    proc.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      if (stdout.length + text.length > MAX_OUTPUT_BYTES) {
        stdout += text.slice(0, Math.max(0, MAX_OUTPUT_BYTES - stdout.length));
        truncated = true;
      } else {
        stdout += text;
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      if (stderr.length + text.length > MAX_OUTPUT_BYTES) {
        stderr += text.slice(0, Math.max(0, MAX_OUTPUT_BYTES - stderr.length));
        truncated = true;
      } else {
        stderr += text;
      }
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      runningProcesses.delete(sessionId);
      resolve({
        stdout,
        stderr: stderr + err.message + '\n',
        exitCode: 127,
        cwd,
        cwdDisplay: displayHomePath(cwd),
        durationMs: Date.now() - startedAt,
        truncated,
        timedOut,
      });
    });

    proc.on('close', (code) => {
      clearTimeout(timer);
      runningProcesses.delete(sessionId);

      let nextCwd = cwd;
      const markerIdx = stdout.lastIndexOf(`\n${marker}`);
      if (markerIdx >= 0) {
        const after = stdout.slice(markerIdx + marker.length + 1).trim();
        stdout = stdout.slice(0, markerIdx);
        if (after && isInsideHome(after) && fs.existsSync(after)) {
          nextCwd = after;
          sessionCwds.set(sessionId, after);
        }
      }

      if (timedOut) {
        stderr += `\n[Process terminated: exceeded ${Math.round(timeoutMs / 1000)}s timeout]\n`;
      }

      resolve({
        stdout,
        stderr,
        exitCode: timedOut ? 124 : code ?? 0,
        cwd: nextCwd,
        cwdDisplay: displayHomePath(nextCwd),
        durationMs: Date.now() - startedAt,
        truncated,
        timedOut,
      });
    });
  });
}

export function registerTermuxRoutes(app: Express): void {
  ensureTermuxHome();

  app.post('/api/termux/exec', async (req: Request, res: Response) => {
    const body = req.body as { command?: string; sessionId?: string; background?: boolean; timeoutMs?: number };
    const command = typeof body.command === 'string' ? body.command : '';
    if (!command.trim()) {
      return res.status(400).json({ error: 'الأمر فارغ' });
    }
    if (command.length > 32_000) {
      return res.status(400).json({ error: 'طول الأمر يتجاوز الحد المسموح' });
    }
    if (body.background) {
      const job = startTermuxBackgroundJob(command, body.sessionId || 'default');
      return res.json({
        stdout: `[background job started] ${job.id} (pid: ${job.pid})\n`,
        stderr: '',
        exitCode: 0,
        cwd: sessionCwds.get(sanitizeSessionId(body.sessionId)) || TERMUX_HOME,
        cwdDisplay: displayHomePath(sessionCwds.get(sanitizeSessionId(body.sessionId)) || TERMUX_HOME),
        durationMs: 1,
        truncated: false,
        timedOut: false,
        backgroundJob: { id: job.id, pid: job.pid, status: job.status, command: job.command },
      });
    }
    const result = await executeTermuxCommand(command, body.sessionId || 'default', {
      timeoutMs: body.timeoutMs,
    });
    res.json(result);
  });

  app.get('/api/termux/jobs', (_req: Request, res: Response) => {
    res.json({ jobs: listTermuxBackgroundJobs() });
  });

  app.post('/api/termux/kill', (req: Request, res: Response) => {
    const sessionId = sanitizeSessionId((req.body as { sessionId?: string; jobId?: string })?.jobId || (req.body as { sessionId?: string })?.sessionId);
    const proc = runningProcesses.get(sessionId);
    const job = bgJobs.get(sessionId);
    if (proc) {
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      runningProcesses.delete(sessionId);
      if (job) {
        job.status = 'killed';
        job.finishedAt = Date.now();
      }
      return res.json({ killed: true });
    }
    res.json({ killed: false });
  });

  app.get('/api/termux/files', (req: Request, res: Response) => {
    ensureTermuxHome();
    const rel = typeof req.query.dir === 'string' ? req.query.dir : '';
    const targetDir = resolveHomePath(rel || '.', TERMUX_HOME);
    if (!targetDir || !fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
      return res.status(403).json({ error: 'مسار المجلد غير صالح' });
    }
    try {
      const entries = fs.readdirSync(targetDir, { withFileTypes: true }).map((entry) => {
        const full = path.join(targetDir, entry.name);
        const relPath = path.relative(TERMUX_HOME, full).replace(/\\/g, '/');
        let size = 0;
        let mtime = 0;
        try {
          const st = fs.statSync(full);
          size = st.size;
          mtime = st.mtimeMs;
        } catch {
          // ignore
        }
        return {
          name: entry.name,
          path: relPath,
          isDirectory: entry.isDirectory(),
          size,
          mtime,
        };
      });
      entries.sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      res.json({
        dir: path.relative(TERMUX_HOME, targetDir).replace(/\\/g, '/'),
        displayDir: displayHomePath(targetDir),
        entries,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر قراءة الملفات' });
    }
  });

  app.get('/api/termux/file', (req: Request, res: Response) => {
    ensureTermuxHome();
    const rel = typeof req.query.path === 'string' ? req.query.path : '';
    const target = resolveHomePath(rel, TERMUX_HOME);
    if (!target || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
      return res.status(404).json({ error: 'الملف غير موجود أو المسار غير مسموح' });
    }
    try {
      const content = fs.readFileSync(target, 'utf8').slice(0, MAX_FILE_READ_BYTES);
      res.json({
        path: path.relative(TERMUX_HOME, target).replace(/\\/g, '/'),
        displayPath: displayHomePath(target),
        content,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر قراءة الملف' });
    }
  });

  app.post('/api/termux/file', (req: Request, res: Response) => {
    ensureTermuxHome();
    const body = req.body as { path?: string; content?: string };
    const rel = typeof body.path === 'string' ? body.path : '';
    const content = typeof body.content === 'string' ? body.content : '';
    if (!rel.trim()) return res.status(400).json({ error: 'اسم الملف مطلوب' });
    if (Buffer.byteLength(content, 'utf8') > MAX_FILE_WRITE_BYTES) {
      return res.status(413).json({ error: 'حجم الملف كبير جداً' });
    }
    const target = resolveHomePath(rel, TERMUX_HOME);
    if (!target || target === TERMUX_HOME) {
      return res.status(403).json({ error: 'مسار الملف غير مسموح' });
    }
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content, 'utf8');
      res.json({
        ok: true,
        path: path.relative(TERMUX_HOME, target).replace(/\\/g, '/'),
        displayPath: displayHomePath(target),
        size: Buffer.byteLength(content, 'utf8'),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر حفظ الملف' });
    }
  });

  app.get('/api/termux/download', (req: Request, res: Response) => {
    ensureTermuxHome();
    const rel = typeof req.query.path === 'string' ? req.query.path : '';
    const target = resolveHomePath(rel, TERMUX_HOME);
    if (!target || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
      return res.status(404).json({ error: 'الملف غير موجود' });
    }
    const filename = path.basename(target).replace(/[^a-zA-Z0-9._-]/g, '_') || 'file';
    const stat = fs.statSync(target);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    fs.createReadStream(target).pipe(res);
  });

  // Safe reusable live extension scripts/styles isolated inside data/nawa-extensions/
  app.get('/api/termux/extensions', (_req: Request, res: Response) => {
    try {
      fs.mkdirSync(NAWA_EXTENSIONS_DIR, { recursive: true });
      const files = fs
        .readdirSync(NAWA_EXTENSIONS_DIR, { withFileTypes: true })
        .filter((e) => e.isFile() && ALLOWED_EXTENSION_FILE_RE.test(e.name))
        .map((e) => {
          const full = path.join(NAWA_EXTENSIONS_DIR, e.name);
          const st = fs.statSync(full);
          return {
            name: e.name,
            size: st.size,
            updatedAt: st.mtimeMs,
          };
        })
        .sort((a, b) => b.updatedAt - a.updatedAt);
      res.json({ files });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر قراءة الإضافات' });
    }
  });

  app.get('/api/termux/extensions/:name', (req: Request, res: Response) => {
    const name = typeof req.params.name === 'string' ? req.params.name.trim() : '';
    if (!ALLOWED_EXTENSION_FILE_RE.test(name)) {
      return res.status(400).json({ error: 'اسم ملف الإضافة غير صالح' });
    }
    const target = path.resolve(NAWA_EXTENSIONS_DIR, name);
    if (!target.startsWith(NAWA_EXTENSIONS_DIR + path.sep) || !fs.existsSync(target)) {
      return res.status(404).json({ error: 'الإضافة غير موجودة' });
    }
    try {
      res.json({ name, content: fs.readFileSync(target, 'utf8').slice(0, MAX_FILE_READ_BYTES) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر قراءة الإضافة' });
    }
  });

  app.post('/api/termux/extensions', (req: Request, res: Response) => {
    const body = req.body as { name?: string; content?: string };
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const content = typeof body.content === 'string' ? body.content : '';
    if (!ALLOWED_EXTENSION_FILE_RE.test(name)) {
      return res.status(400).json({ error: 'اسم الملف غير مسموح (استخدم أحرف/أرقام وامتداد .css/.js/.html/.json/.sh/.py/.txt)' });
    }
    if (Buffer.byteLength(content, 'utf8') > 256 * 1024) {
      return res.status(413).json({ error: 'حجم الإضافة كبير جداً' });
    }
    try {
      fs.mkdirSync(NAWA_EXTENSIONS_DIR, { recursive: true });
      const target = path.resolve(NAWA_EXTENSIONS_DIR, name);
      if (!target.startsWith(NAWA_EXTENSIONS_DIR + path.sep)) {
        return res.status(403).json({ error: 'مسار غير مسموح' });
      }
      fs.writeFileSync(target, content, 'utf8');
      res.json({ ok: true, name, size: Buffer.byteLength(content, 'utf8'), updatedAt: Date.now() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر حفظ الإضافة' });
    }
  });

  app.delete('/api/termux/extensions/:name', (req: Request, res: Response) => {
    const name = typeof req.params.name === 'string' ? req.params.name.trim() : '';
    if (!ALLOWED_EXTENSION_FILE_RE.test(name)) {
      return res.status(400).json({ error: 'اسم ملف الإضافة غير صالح' });
    }
    const target = path.resolve(NAWA_EXTENSIONS_DIR, name);
    if (!target.startsWith(NAWA_EXTENSIONS_DIR + path.sep)) {
      return res.status(403).json({ error: 'مسار غير مسموح' });
    }
    try {
      if (fs.existsSync(target)) fs.unlinkSync(target);
      res.json({ ok: true, deleted: name });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر حذف الإضافة' });
    }
  });

  app.post('/api/termux/safe-fetch', async (req: Request, res: Response) => {
    const rawUrl = typeof (req.body as { url?: string })?.url === 'string' ? (req.body as { url: string }).url.trim() : '';
    const safeUrl = sanitizeExternalUrl(rawUrl);
    if (!safeUrl) {
      return res.status(400).json({ error: 'الرابط غير صالح' });
    }
    try {
      const parsed = new URL(safeUrl);
      if (isRestrictedNetworkHost(parsed.hostname)) {
        return res.status(403).json({ error: 'الوصول إلى الشبكات الداخلية أو الخاصة محظور للأمان' });
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      try {
        const resp = await fetch(safeUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: { 'User-Agent': 'Nawa-Extension-Fetch/1.0' },
        });
        if (resp.status >= 300 && resp.status < 400) {
          const loc = resp.headers.get('location');
          if (!loc) return res.status(400).json({ error: 'تحويل رابط غير صالح' });
          const next = new URL(loc, safeUrl);
          if (isRestrictedNetworkHost(next.hostname) || !['http:', 'https:'].includes(next.protocol)) {
            return res.status(403).json({ error: 'تم حظر تحويل الرابط إلى مضيف داخلي' });
          }
          const resp2 = await fetch(next.toString(), {
            method: 'GET',
            redirect: 'manual',
            signal: controller.signal,
            headers: { 'User-Agent': 'Nawa-Extension-Fetch/1.0' },
          });
          const bodyText = (await resp2.text()).slice(0, 64 * 1024);
          return res.json({ ok: resp2.ok, status: resp2.status, url: next.toString(), contentType: resp2.headers.get('content-type') || '', body: bodyText });
        }
        const bodyText = (await resp.text()).slice(0, 64 * 1024);
        return res.json({ ok: resp.ok, status: resp.status, url: safeUrl, contentType: resp.headers.get('content-type') || '', body: bodyText });
      } finally {
        clearTimeout(timeout);
      }
    } catch (err) {
      return res.status(502).json({ error: err instanceof Error ? err.message : 'تعذر جلب الرابط الخارجي' });
    }
  });

  const TERMUX_PROJECTS_DIR = path.resolve(TERMUX_HOME, 'projects');
  const PREVIEW_MIME: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
    '.txt': 'text/plain; charset=utf-8',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.mp4': 'video/mp4',
  };

  app.get('/api/termux/previews', (_req: Request, res: Response) => {
    try {
      fs.mkdirSync(TERMUX_PROJECTS_DIR, { recursive: true });
      const entries = fs.readdirSync(TERMUX_PROJECTS_DIR, { withFileTypes: true });
      const projects = entries
        .filter((d) => d.isDirectory() && /^[a-zA-Z0-9_-]{1,64}$/.test(d.name))
        .map((d) => {
          const dir = path.join(TERMUX_PROJECTS_DIR, d.name);
          const hasIndex = fs.existsSync(path.join(dir, 'index.html'));
          const stat = fs.statSync(dir);
          return {
            name: d.name,
            hasIndex,
            previewUrl: hasIndex ? `/api/termux/preview/${encodeURIComponent(d.name)}/index.html` : null,
            updatedAt: stat.mtimeMs,
          };
        })
        .sort((a, b) => b.updatedAt - a.updatedAt);
      res.json({ projects });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر قراءة مشاريع Termux' });
    }
  });

  app.use('/api/termux/preview/:project', (req: Request, res: Response) => {
    const project = String(req.params.project || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(project)) {
      return res.status(400).send('Invalid project name');
    }
    const projectRoot = path.resolve(TERMUX_PROJECTS_DIR, project);
    if (!projectRoot.startsWith(TERMUX_PROJECTS_DIR + path.sep) || !fs.existsSync(projectRoot)) {
      return res.status(404).send('Project not found');
    }
    const relPath = (req.path || '/').replace(/^\/+/, '');
    if (!relPath) {
      return res.redirect(302, `/api/termux/preview/${encodeURIComponent(project)}/index.html`);
    }
    const targetFile = path.resolve(projectRoot, relPath);
    if (!targetFile.startsWith(projectRoot + path.sep)) {
      return res.status(403).send('Forbidden');
    }
    const resolvedFile =
      fs.existsSync(targetFile) && fs.statSync(targetFile).isDirectory()
        ? path.join(targetFile, 'index.html')
        : targetFile;
    if (!resolvedFile.startsWith(projectRoot + path.sep) || !fs.existsSync(resolvedFile)) {
      return res.status(404).send('File not found');
    }
    const ext = path.extname(resolvedFile).toLowerCase();
    res.setHeader('Content-Type', PREVIEW_MIME[ext] || 'application/octet-stream');
    res.setHeader('Content-Security-Policy', "sandbox allow-scripts allow-forms allow-modals allow-popups");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(resolvedFile);
  });

  // Downloadable Termux + ADB/Shizuku two-way Auto-Click & live screen-reading daemon
  app.get('/api/termux/android-bridge.sh', (req: Request, res: Response) => {
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000');
    const safeHost = rawHost.replace(/[^a-zA-Z0-9.:-]/g, '');
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim() === 'http' ? 'http' : 'https';
    const baseUrl = `${proto}://${safeHost}`;
    const script = `#!/data/data/com.termux/files/usr/bin/bash
# Nawa Autonomous Android Auto-Click & Screen Vision Daemon (Termux + ADB/Shizuku)
# Requirements on Android (with your explicit consent):
#   1) Install Termux (F-Droid): pkg install -y curl python jq
#      (Optional for Arabic typing: ADBKeyboard or Termux:API clipboard)
#      (Optional for smaller fast screenshots: python-pillow)
#   2) Enable Wireless Debugging -> adb pair <ip>:<pair_port> && adb connect <ip>:<port>
#      (OR use Shizuku + rish)
#   3) Run autonomous two-way mode for Nawa:
#      ./nawa-android-bridge.sh daemon
# Other commands:
#   ./nawa-android-bridge.sh screen          # Upload live UI nodes (buttons + coordinates)
#   ./nawa-android-bridge.sh shot            # Upload live screenshot
#   ./nawa-android-bridge.sh tap <x> <y>
#   ./nawa-android-bridge.sh tap_text "تحديث"
#   ./nawa-android-bridge.sh swipe <x1> <y1> <x2> <y2> [ms]
#   ./nawa-android-bridge.sh text "hello"
#   ./nawa-android-bridge.sh launch <pkg>
#   ./nawa-android-bridge.sh uninstall <pkg>
#   ./nawa-android-bridge.sh app_info <pkg>
#   ./nawa-android-bridge.sh key 3           # HOME=3, BACK=4, ENTER=66, PLAY_PAUSE=85

NAWA_URL="\${NAWA_URL:-${baseUrl}}"
BACKEND="none"
if command -v adb >/dev/null 2>&1 && adb get-state >/dev/null 2>&1; then
  BACKEND="adb"
elif command -v rish >/dev/null 2>&1; then
  BACKEND="shizuku"
fi

RUN_CMD() {
  if [ "$BACKEND" = "adb" ]; then
    adb shell "$@"
  elif [ "$BACKEND" = "shizuku" ]; then
    rish -c "$*"
  else
    echo "Error: Neither ADB (connected) nor Shizuku (rish) found." >&2
    return 1
  fi
}

GET_SIZE() {
  WM="$(RUN_CMD wm size 2>/dev/null | grep -oE '[0-9]+x[0-9]+' | tail -n 1 || true)"
  if [ -n "$WM" ]; then
    echo "$WM"
  else
    echo "1080x2400"
  fi
}

SEND_SCREEN() {
  APP_LINE="$(RUN_CMD dumpsys window displays 2>/dev/null | grep -E 'mCurrentFocus|mFocusedApp' | head -n 1 || true)"
  WM_SIZE="$(GET_SIZE)"
  SCREEN_W="\${WM_SIZE%x*}"
  SCREEN_H="\${WM_SIZE#*x}"
  RUN_CMD uiautomator dump /sdcard/__nawa_ui.xml >/dev/null 2>&1 || true
  UI_XML="$(RUN_CMD cat /sdcard/__nawa_ui.xml 2>/dev/null || true)"
  python3 - "$NAWA_URL" "$APP_LINE" "$UI_XML" "$SCREEN_W" "$SCREEN_H" <<'PY'
import json, sys, urllib.request
url, app_line, ui_xml, sw, sh = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4] or 1080), int(sys.argv[5] or 2400)
payload = json.dumps({
    "appLabel": app_line[:120],
    "windowTitle": app_line[:160],
    "screenWidth": sw,
    "screenHeight": sh,
    "uiXml": ui_xml[:160000],
}).encode("utf-8")
req = urllib.request.Request(url + "/api/android-bridge/screen", data=payload, headers={"Content-Type": "application/json"}, method="POST")
try:
    with urllib.request.urlopen(req, timeout=8) as r:
        print(r.read().decode("utf-8"))
except Exception as e:
    print("screen upload err:", e, file=sys.stderr)
PY
}

SEND_SHOT() {
  TMP_PNG="/data/data/com.termux/files/usr/tmp/nawa_shot.png"
  mkdir -p "$(dirname "$TMP_PNG")"
  if [ "$BACKEND" = "adb" ]; then
    adb exec-out screencap -p > "$TMP_PNG" 2>/dev/null || (RUN_CMD screencap -p /sdcard/__nawa_shot.png && adb pull /sdcard/__nawa_shot.png "$TMP_PNG" >/dev/null 2>&1)
  else
    RUN_CMD screencap -p /sdcard/__nawa_shot.png >/dev/null 2>&1 && cp /sdcard/__nawa_shot.png "$TMP_PNG" 2>/dev/null || true
  fi
  python3 - "$NAWA_URL" "$TMP_PNG" <<'PY'
import base64, io, json, os, sys, urllib.request
url, path = sys.argv[1], sys.argv[2]
if not os.path.exists(path) or os.path.getsize(path) < 100:
    print("no screenshot captured")
    sys.exit(0)
mime = "image/png"
with open(path, "rb") as f:
    raw = f.read()
try:
    from PIL import Image
    im = Image.open(io.BytesIO(raw)).convert("RGB")
    if im.width > 900:
        nh = int(im.height * (900.0 / im.width))
        im = im.resize((900, max(1, nh)))
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=76, optimize=True)
    raw = buf.getvalue()
    mime = "image/jpeg"
except Exception:
    pass
b64 = base64.b64encode(raw).decode("ascii")
if len(b64) > 3500000:
    print("screenshot too large; install python-pillow for auto resize")
    sys.exit(0)
payload = json.dumps({"screenshotBase64": b64, "screenshotMimeType": mime}).encode("utf-8")
req = urllib.request.Request(url + "/api/android-bridge/screen", data=payload, headers={"Content-Type": "application/json"}, method="POST")
try:
    with urllib.request.urlopen(req, timeout=15) as r:
        print(r.read().decode("utf-8"))
except Exception as e:
    print("shot upload err:", e, file=sys.stderr)
PY
}

FIND_NODE_COORDS() {
  TARGET_TXT="$1"
  RUN_CMD uiautomator dump /sdcard/__nawa_ui.xml >/dev/null 2>&1 || true
  UI_XML="$(RUN_CMD cat /sdcard/__nawa_ui.xml 2>/dev/null || true)"
  python3 - "$TARGET_TXT" "$UI_XML" <<'PY'
import re, sys
target, xml = sys.argv[1], sys.argv[2]
def norm(s):
    s = (s or "").lower()
    s = re.sub(r"[أإآ]", "ا", s)
    s = s.replace("ة", "ه").replace("ى", "ي")
    s = re.sub(r"[\\u064B-\\u0652]", "", s)
    return re.sub(r"\\s+", " ", s).strip()
q = norm(target)
best = None
for m in re.finditer(r"<node\\b([^>]+?)/?>", xml):
    attrs = m.group(1)
    def attr(k):
        mm = re.search(k + r'="([^"]*)"', attrs)
        return mm.group(1).strip() if mm else ""
    t, d, rid, b = attr("text"), attr("content-desc"), attr("resource-id").split("/")[-1], attr("bounds")
    bm = re.search(r"\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]", b)
    if not bm:
        continue
    tn, dn, rn = norm(t), norm(d), norm(rid)
    score = 0
    if tn == q or dn == q: score = 100
    elif tn.startswith(q) or dn.startswith(q): score = 80
    elif q and (q in tn or q in dn): score = 65
    elif len(q) >= 3 and len(tn) >= 3 and tn in q: score = 45
    elif rn and q in rn: score = 35
    if score == 0:
        continue
    if attr("clickable") == "true":
        score += 15
    cx = (int(bm.group(1)) + int(bm.group(3))) // 2
    cy = (int(bm.group(2)) + int(bm.group(4))) // 2
    if best is None or score > best[0]:
        best = (score, cx, cy, t or d or rid)
if best:
    print(f"{best[1]} {best[2]} {best[3]}")
PY
}

TYPE_TEXT() {
  TXT="$1"
  HAS_NON_ASCII="$(python3 -c 'import sys; print("1" if any(ord(c) > 127 for c in sys.argv[1]) else "0")' "$TXT" 2>/dev/null || echo "0")"
  if [ "$HAS_NON_ASCII" = "1" ]; then
    # Try ADBKeyboard broadcast first for reliable Arabic/UTF-8 typing
    if RUN_CMD ime list -s 2>/dev/null | grep -qi "adbkeyboard"; then
      RUN_CMD am broadcast -a ADB_INPUT_TEXT --es msg "$TXT" >/dev/null 2>&1 && echo "typed via ADBKeyboard" && return 0
    fi
    # Fallback: Termux clipboard + Android paste keyevent (279)
    if command -v termux-clipboard-set >/dev/null 2>&1; then
      printf '%s' "$TXT" | termux-clipboard-set
      sleep 0.15
      RUN_CMD input keyevent 279 >/dev/null 2>&1 && echo "pasted UTF-8 text via clipboard" && return 0
    fi
    echo "Arabic typing requires ADBKeyboard or Termux:API clipboard (termux-clipboard-set)." >&2
    return 1
  else
    ESCAPED="\${TXT// /%s}"
    RUN_CMD input text "$ESCAPED"
  fi
}

EXEC_ONE() {
  ACTION="$1"
  X="$2"
  Y="$3"
  X2="$4"
  Y2="$5"
  DUR="$6"
  TXT="$7"
  KEY="$8"
  PKG="$9"
  LINK="\${10}"
  case "$ACTION" in
    tap) RUN_CMD input tap "$X" "$Y" ;;
    tap_text)
      MATCH="$(FIND_NODE_COORDS "$TXT")"
      if [ -z "$MATCH" ]; then
        echo "element not found on screen: $TXT" >&2
        return 1
      fi
      MX="\$(echo "$MATCH" | awk '{print $1}')"
      MY="\$(echo "$MATCH" | awk '{print $2}')"
      echo "tapped: $MATCH"
      RUN_CMD input tap "$MX" "$MY"
      ;;
    double_tap) RUN_CMD input tap "$X" "$Y"; sleep 0.08; RUN_CMD input tap "$X" "$Y" ;;
    long_press) RUN_CMD input swipe "$X" "$Y" "$X" "$Y" "\${DUR:-700}" ;;
    swipe) RUN_CMD input swipe "$X" "$Y" "$X2" "$Y2" "\${DUR:-280}" ;;
    scroll_down)
      WM_SIZE="$(GET_SIZE)"; SW="\${WM_SIZE%x*}"; SH="\${WM_SIZE#*x}"
      CX=\$((SW / 2)); Y1=\$((SH * 72 / 100)); Y2=\$((SH * 24 / 100))
      RUN_CMD input swipe "$CX" "$Y1" "$CX" "$Y2" "\${DUR:-320}"
      ;;
    scroll_up)
      WM_SIZE="$(GET_SIZE)"; SW="\${WM_SIZE%x*}"; SH="\${WM_SIZE#*x}"
      CX=\$((SW / 2)); Y1=\$((SH * 28 / 100)); Y2=\$((SH * 76 / 100))
      RUN_CMD input swipe "$CX" "$Y1" "$CX" "$Y2" "\${DUR:-320}"
      ;;
    text) TYPE_TEXT "$TXT" ;;
    key) RUN_CMD input keyevent "$KEY" ;;
    launch) RUN_CMD monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 ;;
    open_url) RUN_CMD am start -a android.intent.action.VIEW -d "$LINK" ;;
    uninstall) RUN_CMD am start -a android.intent.action.DELETE -d "package:$PKG" ;;
    app_info) RUN_CMD am start -a android.settings.APPLICATION_DETAILS_SETTINGS -d "package:$PKG" ;;
    wait)
      WAIT_SEC="$(python3 -c 'import sys; ms=max(200,min(6000,int(sys.argv[1] or 1000))); print(f"{ms/1000:.2f}")' "\${DUR:-1000}" 2>/dev/null || echo "1.0")"
      sleep "$WAIT_SEC"
      ;;
    read_screen) SEND_SCREEN ;;
    screenshot) SEND_SHOT ;;
    *) echo "unknown action: $ACTION"; return 1 ;;
  esac
}

case "$1" in
  daemon)
    DEV_MODEL="$(RUN_CMD getprop ro.product.model 2>/dev/null | tr -d '\\r\\n' | head -c 60 | sed 's/ /%20/g' || true)"
    DEV_VER="$(RUN_CMD getprop ro.build.version.release 2>/dev/null | tr -d '\\r\\n' | head -c 20 | sed 's/ /%20/g' || true)"
    echo "Nawa Auto-Click Daemon connected -> $NAWA_URL (backend: $BACKEND, model: \${DEV_MODEL:-unknown})"
    while true; do
      RESP="$(curl -sS --max-time 8 "$NAWA_URL/api/android-bridge/poll?backend=$BACKEND&model=$DEV_MODEL&android=$DEV_VER" || true)"
      if [ -n "$RESP" ]; then
        python3 - "$NAWA_URL" "$RESP" <<'PY' | while IFS=$'\\t' read -r ID ACTION X Y X2 Y2 DUR TXT KEY PKG LINK; do
import json, sys
try:
    data = json.loads(sys.argv[2])
    for c in data.get("commands", []):
        row = [c.get("id",""), c.get("action",""), str(c.get("x","")), str(c.get("y","")), str(c.get("x2","")), str(c.get("y2","")), str(c.get("durationMs","280")), (c.get("text") or "").replace("\\t"," ").replace("\\n"," "), str(c.get("keyCode","")), c.get("packageName",""), c.get("url","")]
        print("\\t".join(row))
except Exception:
    pass
PY
          [ -z "$ID" ] && continue
          OUT="$(EXEC_ONE "$ACTION" "$X" "$Y" "$X2" "$Y2" "$DUR" "$TXT" "$KEY" "$PKG" "$LINK" 2>&1)"
          RC=$?
          OK="true"
          [ $RC -ne 0 ] && OK="false"
          # Refresh live UI snapshot automatically after actions so Nawa sees the result immediately
          case "$ACTION" in
            launch|open_url|uninstall|app_info) sleep 1.6; SEND_SCREEN >/dev/null 2>&1 || true ;;
            tap|tap_text|double_tap|long_press|swipe|scroll_down|scroll_up|text|key|wait) sleep 0.7; SEND_SCREEN >/dev/null 2>&1 || true ;;
          esac
          python3 - "$NAWA_URL" "$ID" "$OK" "$OUT" <<'ACKPY'
import json, sys, urllib.request
url, cid, ok_s, out = sys.argv[1], sys.argv[2], sys.argv[3] == "true", sys.argv[4][:500]
payload = json.dumps({"id": cid, "ok": ok_s, "result": out}).encode("utf-8")
req = urllib.request.Request(url + "/api/android-bridge/ack", data=payload, headers={"Content-Type": "application/json"}, method="POST")
try:
    urllib.request.urlopen(req, timeout=8).read()
except Exception:
    pass
ACKPY
        done
      fi
      sleep 0.9
    done
    ;;
  screen) SEND_SCREEN ;;
  shot) SEND_SHOT ;;
  launch) EXEC_ONE launch "" "" "" "" "" "" "" "$2" "" ;;
  uninstall) EXEC_ONE uninstall "" "" "" "" "" "" "" "$2" "" ;;
  app_info) EXEC_ONE app_info "" "" "" "" "" "" "" "$2" "" ;;
  url) EXEC_ONE open_url "" "" "" "" "" "" "" "" "$2" ;;
  tap) EXEC_ONE tap "$2" "$3" "" "" "" "" "" "" "" ;;
  tap_text) shift; EXEC_ONE tap_text "" "" "" "" "" "$*" "" "" "" ;;
  swipe) EXEC_ONE swipe "$2" "$3" "$4" "$5" "\${6:-280}" "" "" "" "" ;;
  scroll_down) EXEC_ONE scroll_down "" "" "" "" "320" "" "" "" "" ;;
  scroll_up) EXEC_ONE scroll_up "" "" "" "" "320" "" "" "" "" ;;
  text) shift; EXEC_ONE text "" "" "" "" "" "$*" "" "" "" ;;
  key) EXEC_ONE key "" "" "" "" "" "" "$2" "" "" ;;
  battery)
    INFO="$(RUN_CMD dumpsys battery 2>/dev/null | tr '\\n' ' ' | sed 's/"/\\x27/g')"
    curl -sS -X POST "$NAWA_URL/api/outside-context" \\
      -H "Content-Type: application/json" \\
      -d "{\\"appLabel\\":\\"Android Bridge\\",\\"title\\":\\"حالة البطارية\\",\\"text\\":\\"$INFO\\"}"
    echo
    ;;
  sync)
    shift
    MSG="\${*//\\"/}"
    curl -sS -X POST "$NAWA_URL/api/outside-context" \\
      -H "Content-Type: application/json" \\
      -d "{\\"appLabel\\":\\"Android Bridge\\",\\"title\\":\\"حالة الجهاز\\",\\"text\\":\\"$MSG\\"}"
    echo
    ;;
  *)
    echo "Commands: daemon | screen | shot | launch <pkg> | uninstall <pkg> | app_info <pkg> | url <url> | tap <x> <y> | tap_text <label> | swipe <x1> <y1> <x2> <y2> [ms] | scroll_down | scroll_up | text <msg> | key <code> | battery | sync <msg>"
    ;;
esac
`;
    res.setHeader('Content-Type', 'text/x-shellscript; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="nawa-android-bridge.sh"');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(script);
  });
}

export function saveNawaExtensionFile(name: string, content: string): { ok: boolean; path?: string; error?: string } {
  const safeName = name.trim();
  if (!ALLOWED_EXTENSION_FILE_RE.test(safeName)) {
    return { ok: false, error: 'اسم ملف الإضافة غير صالح' };
  }
  fs.mkdirSync(NAWA_EXTENSIONS_DIR, { recursive: true });
  const target = path.resolve(NAWA_EXTENSIONS_DIR, safeName);
  if (!target.startsWith(NAWA_EXTENSIONS_DIR + path.sep)) {
    return { ok: false, error: 'مسار غير مسموح' };
  }
  fs.writeFileSync(target, content.slice(0, 256 * 1024), 'utf8');
  return { ok: true, path: `data/nawa-extensions/${safeName}` };
}
