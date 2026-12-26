import { useEffect, useRef, useState } from 'react';
import {
  evaluateAutomationRules,
  type AutomationRule,
  type DeviceTelemetrySnapshot,
} from '../utils/smartAutomator';

interface BatteryManagerLike extends EventTarget {
  level: number;
  charging: boolean;
}

interface NavigatorWithBattery extends Navigator {
  getBattery?: () => Promise<BatteryManagerLike>;
}

interface UseSmartAutomatorOptions {
  rules: AutomationRule[];
  isOnline: boolean;
  onRuleTriggered: (rule: AutomationRule, snapshot: DeviceTelemetrySnapshot) => void;
  onRulesUpdated: (updater: (prev: AutomationRule[]) => AutomationRule[]) => void;
}

export function useSmartAutomator({
  rules,
  isOnline,
  onRuleTriggered,
  onRulesUpdated,
}: UseSmartAutomatorOptions): DeviceTelemetrySnapshot {
  const startedAtRef = useRef<number>(Date.now());
  const lastActivityAtRef = useRef<number>(Date.now());
  const rulesRef = useRef<AutomationRule[]>(rules);
  rulesRef.current = rules;
  const onRuleTriggeredRef = useRef(onRuleTriggered);
  onRuleTriggeredRef.current = onRuleTriggered;
  const onRulesUpdatedRef = useRef(onRulesUpdated);
  onRulesUpdatedRef.current = onRulesUpdated;

  const [battery, setBattery] = useState<{
    level: number | null;
    charging: boolean | null;
    supported: boolean;
  }>({ level: null, charging: null, supported: false });

  const [clockTick, setClockTick] = useState(() => Date.now());

  // Track real browser Battery API if available
  useEffect(() => {
    if (typeof navigator === 'undefined') return;
    const nav = navigator as NavigatorWithBattery;
    if (typeof nav.getBattery !== 'function') return;
    let disposed = false;
    let manager: BatteryManagerLike | null = null;
    const sync = () => {
      if (disposed || !manager) return;
      setBattery({
        level: Math.round(manager.level * 100),
        charging: Boolean(manager.charging),
        supported: true,
      });
    };
    nav
      .getBattery()
      .then((bm) => {
        if (disposed) return;
        manager = bm;
        sync();
        bm.addEventListener('levelchange', sync);
        bm.addEventListener('chargingchange', sync);
      })
      .catch(() => {
        /* ignore unsupported battery api */
      });
    return () => {
      disposed = true;
      if (manager) {
        manager.removeEventListener('levelchange', sync);
        manager.removeEventListener('chargingchange', sync);
      }
    };
  }, []);

  // Track real user activity for idle timer
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const markActive = () => {
      lastActivityAtRef.current = Date.now();
    };
    window.addEventListener('pointerdown', markActive, { passive: true });
    window.addEventListener('keydown', markActive, { passive: true });
    window.addEventListener('scroll', markActive, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', markActive);
      window.removeEventListener('keydown', markActive);
      window.removeEventListener('scroll', markActive);
    };
  }, []);

  const now = new Date(clockTick);
  const snapshot: DeviceTelemetrySnapshot = {
    hour: now.getHours(),
    minute: now.getMinutes(),
    timeLabel: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
    batteryLevel: battery.level,
    batteryCharging: battery.charging,
    batterySupported: battery.supported,
    sessionMinutes: Math.max(0, Math.floor((clockTick - startedAtRef.current) / 60_000)),
    idleMinutes: Math.max(0, Math.floor((clockTick - lastActivityAtRef.current) / 60_000)),
    isOnline,
  };
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  // Tick every 30s and evaluate automation rules
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const evaluate = () => {
      const nowMs = Date.now();
      setClockTick(nowMs);
      const d = new Date(nowMs);
      const snap: DeviceTelemetrySnapshot = {
        ...snapshotRef.current,
        hour: d.getHours(),
        minute: d.getMinutes(),
        timeLabel: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
        sessionMinutes: Math.max(0, Math.floor((nowMs - startedAtRef.current) / 60_000)),
        idleMinutes: Math.max(0, Math.floor((nowMs - lastActivityAtRef.current) / 60_000)),
      };
      const due = evaluateAutomationRules(rulesRef.current, snap, nowMs);
      if (due.length > 0) {
        const dueIds = new Set(due.map((r) => r.id));
        onRulesUpdatedRef.current((prev) =>
          prev.map((r) => (dueIds.has(r.id) ? { ...r, lastTriggeredAt: nowMs } : r))
        );
        for (const r of due) {
          onRuleTriggeredRef.current(r, snap);
          if (
            typeof Notification !== 'undefined' &&
            Notification.permission === 'granted' &&
            r.message
          ) {
            try {
              new Notification('نواة', { body: r.message });
            } catch {
              /* ignore restricted notification contexts */
            }
          }
        }
      }
    };
    evaluate();
    const timer = window.setInterval(evaluate, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  return snapshot;
}
