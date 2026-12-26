import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import {
  applyUiControlCommand,
  DEFAULT_UI_CONTROL_STATE,
  generateUiOverridesCss,
  normalizeUiControlState,
  type UiControlState,
  type UiDomCommand,
} from '../src/utils/uiControl.ts';
import {
  applyDynamicWidgetCommand,
  type DynamicWidget,
  type DynamicWidgetCommand,
} from '../src/utils/dynamicWidgets.ts';

export interface PersistedAppUiPayload {
  state: UiControlState;
  widgets: DynamicWidget[];
  revision: number;
  savedAt: number;
}

export interface AppUiStorageOptions {
  rootDir?: string;
}

function getStoragePaths(opts?: AppUiStorageOptions) {
  const rootDir = path.resolve(opts?.rootDir || process.cwd());
  const dataDir = path.join(rootDir, 'data');
  const publicDir = path.join(rootDir, 'public');
  return {
    rootDir,
    dataDir,
    publicDir,
    stateJsonPath: path.join(dataDir, 'app-ui-state.json'),
    publicCssPath: path.join(publicDir, 'nawa-saved-overrides.css'),
    dataCssPath: path.join(dataDir, 'nawa-saved-overrides.css'),
  };
}

function atomicWriteFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function loadSavedAppUiState(opts?: AppUiStorageOptions): PersistedAppUiPayload {
  const { stateJsonPath } = getStoragePaths(opts);
  if (!fs.existsSync(stateJsonPath)) {
    return {
      state: normalizeUiControlState(DEFAULT_UI_CONTROL_STATE),
      widgets: [],
      revision: 0,
      savedAt: 0,
    };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(stateJsonPath, 'utf8')) as Partial<PersistedAppUiPayload>;
    return {
      state: normalizeUiControlState(raw.state ?? raw),
      widgets: Array.isArray(raw.widgets) ? raw.widgets.slice(0, 30) : [],
      revision: typeof raw.revision === 'number' && Number.isFinite(raw.revision) ? raw.revision : 0,
      savedAt: typeof raw.savedAt === 'number' && Number.isFinite(raw.savedAt) ? raw.savedAt : 0,
    };
  } catch {
    return {
      state: normalizeUiControlState(DEFAULT_UI_CONTROL_STATE),
      widgets: [],
      revision: 0,
      savedAt: 0,
    };
  }
}

export function saveAppUiStateToFiles(
  nextStateInput: unknown,
  nextWidgets?: DynamicWidget[],
  opts?: AppUiStorageOptions
): PersistedAppUiPayload & { files: { stateJson: string; overridesCss: string } } {
  const paths = getStoragePaths(opts);
  const current = loadSavedAppUiState(opts);
  const state = normalizeUiControlState(nextStateInput);
  const widgets = Array.isArray(nextWidgets) ? nextWidgets.slice(0, 30) : current.widgets;
  const savedAt = Date.now();
  const payload: PersistedAppUiPayload = {
    state: { ...state, updatedAt: state.updatedAt || savedAt },
    widgets,
    revision: current.revision + 1,
    savedAt,
  };
  const cssHeader = `/* Nawa saved global UI overrides (revision ${payload.revision}) — synced across all devices */\n`;
  const cssContent = cssHeader + generateUiOverridesCss(payload.state) + '\n';

  atomicWriteFile(paths.stateJsonPath, JSON.stringify(payload, null, 2));
  atomicWriteFile(paths.dataCssPath, cssContent);
  atomicWriteFile(paths.publicCssPath, cssContent);

  return {
    ...payload,
    files: {
      stateJson: 'data/app-ui-state.json',
      overridesCss: 'public/nawa-saved-overrides.css',
    },
  };
}

export function applyServerUiDomCommands(
  commands: UiDomCommand[],
  opts?: AppUiStorageOptions
): PersistedAppUiPayload & { files: { stateJson: string; overridesCss: string } } {
  const current = loadSavedAppUiState(opts);
  let nextState = current.state;
  for (const cmd of commands) {
    nextState = applyUiControlCommand(nextState, cmd);
  }
  return saveAppUiStateToFiles(nextState, current.widgets, opts);
}

export function applyServerDynamicWidgetCommands(
  commands: DynamicWidgetCommand[],
  opts?: AppUiStorageOptions
): PersistedAppUiPayload & { files: { stateJson: string; overridesCss: string } } {
  const current = loadSavedAppUiState(opts);
  let nextWidgets = [...current.widgets];
  for (const cmd of commands) {
    nextWidgets = applyDynamicWidgetCommand(nextWidgets, cmd);
  }
  return saveAppUiStateToFiles(current.state, nextWidgets, opts);
}

export function registerAppUiStateRoutes(app: Express): void {
  app.get('/api/app-ui-state', (_req: Request, res: Response) => {
    const saved = loadSavedAppUiState();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      ...saved,
      files: {
        stateJson: 'data/app-ui-state.json',
        overridesCss: 'public/nawa-saved-overrides.css',
      },
    });
  });

  const handleFullSave = (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as { state?: unknown; widgets?: DynamicWidget[] };
      const incomingState = body.state ?? body;
      const saved = saveAppUiStateToFiles(incomingState, body.widgets);
      res.json({ ok: true, ...saved });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر حفظ إعدادات الواجهة في ملفات التطبيق',
      });
    }
  };

  app.post('/api/app-ui-state', handleFullSave);
  app.put('/api/app-ui-state', handleFullSave);

  app.post('/api/app-ui-state/command', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as { command?: UiDomCommand; commands?: UiDomCommand[] };
      const cmds = Array.isArray(body.commands)
        ? body.commands
        : body.command
        ? [body.command]
        : [];
      const saved = applyServerUiDomCommands(cmds);
      res.json({ ok: true, ...saved });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تطبيق وتخزين تعديل الواجهة',
      });
    }
  });

  app.post('/api/app-ui-state/save', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as { state?: unknown; widgets?: DynamicWidget[] };
      const current = loadSavedAppUiState();
      const saved = saveAppUiStateToFiles(body.state ?? current.state, body.widgets ?? current.widgets);
      res.json({
        ok: true,
        ...saved,
        summary: `تم حفظ الواجهة في ملفات التطبيق (${saved.files.stateJson} و ${saved.files.overridesCss}) — نسخة #${saved.revision}.`,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر الحفظ الدائم في ملفات التطبيق',
      });
    }
  });

  app.get('/api/app-ui-state/overrides.css', (_req: Request, res: Response) => {
    const { dataCssPath, publicCssPath } = getStoragePaths();
    res.setHeader('Content-Type', 'text/css; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    if (fs.existsSync(dataCssPath)) {
      res.send(fs.readFileSync(dataCssPath, 'utf8'));
      return;
    }
    if (fs.existsSync(publicCssPath)) {
      res.send(fs.readFileSync(publicCssPath, 'utf8'));
      return;
    }
    const saved = loadSavedAppUiState();
    res.send(generateUiOverridesCss(saved.state));
  });
}
