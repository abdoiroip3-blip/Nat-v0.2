import { useCallback, useEffect, useState } from 'react';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export interface WebPushStatus {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;
  busy: boolean;
  error: string | null;
  lastSentMessage: string | null;
  isIosNonStandalone: boolean;
}

export function useWebPush() {
  const [status, setStatus] = useState<WebPushStatus>({
    supported: false,
    permission: 'unsupported',
    subscribed: false,
    busy: false,
    error: null,
    lastSentMessage: null,
    isIosNonStandalone: false,
  });

  const refreshStatus = useCallback(async () => {
    if (typeof window === 'undefined') return;
    const ua = window.navigator.userAgent.toLowerCase();
    const isIos = /iphone|ipad|ipod/.test(ua);
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    const supported =
      'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    if (!supported) {
      setStatus((prev) => ({
        ...prev,
        supported: false,
        permission: typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
        subscribed: false,
        isIosNonStandalone: isIos && !isStandalone,
      }));
      return;
    }
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      setStatus((prev) => ({
        ...prev,
        supported: true,
        permission: Notification.permission,
        subscribed: Boolean(sub),
        isIosNonStandalone: isIos && !isStandalone,
      }));
    } catch {
      setStatus((prev) => ({
        ...prev,
        supported: true,
        permission: Notification.permission,
        isIosNonStandalone: isIos && !isStandalone,
      }));
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const subscribe = useCallback(async (): Promise<boolean> => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      setStatus((prev) => ({
        ...prev,
        error: 'متصفحك لا يدعم إشعارات الخلفية مباشرة. ثبّت التطبيق كـ PWA وجرّب مجدداً.',
      }));
      return false;
    }
    setStatus((prev) => ({ ...prev, busy: true, error: null, lastSentMessage: null }));
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setStatus((prev) => ({
          ...prev,
          busy: false,
          permission: perm,
          error: 'تم رفض إذن الإشعارات في المتصفح. اسمح به من إعدادات الموقع.',
        }));
        return false;
      }

      // Register existing SW or standalone push-sw.js so push works in both dev and production builds
      let reg = await navigator.serviceWorker.getRegistration();
      if (!reg) {
        reg = await navigator.serviceWorker.register('/push-sw.js', { scope: '/' });
      }
      await navigator.serviceWorker.ready;

      const keyRes = await fetch('/api/push/vapid-public-key');
      if (!keyRes.ok) throw new Error('تعذر جلب مفتاح الإشعارات من الخادم.');
      const keyData = (await keyRes.json()) as { publicKey?: string };
      if (!keyData.publicKey) throw new Error('مفتاح إشعارات الخلفية غير متاح.');

      const existing = await reg.pushManager.getSubscription();
      const subscription =
        existing ||
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(keyData.publicKey),
        }));

      const saveRes = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: subscription.toJSON() }),
      });
      if (!saveRes.ok) throw new Error('تعذر حفظ اشتراك الإشعارات على الخادم.');

      setStatus((prev) => ({
        ...prev,
        supported: true,
        permission: 'granted',
        subscribed: true,
        busy: false,
        error: null,
        lastSentMessage: 'تم تفعيل إشعارات الخلفية — ستصلك تنبيهات نواة حتى بعد إغلاق التطبيق!',
      }));
      return true;
    } catch (err) {
      setStatus((prev) => ({
        ...prev,
        busy: false,
        error: err instanceof Error ? err.message : 'تعذر تفعيل إشعارات الخلفية.',
      }));
      return false;
    }
  }, []);

  const unsubscribe = useCallback(async () => {
    setStatus((prev) => ({ ...prev, busy: true, error: null }));
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        const endpoint = sub.endpoint;
        await sub.unsubscribe().catch(() => {});
        await fetch('/api/push/unsubscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint }),
        }).catch(() => {});
      }
      setStatus((prev) => ({
        ...prev,
        subscribed: false,
        busy: false,
        lastSentMessage: 'تم إيقاف اشتراك إشعارات الخلفية.',
      }));
    } catch {
      setStatus((prev) => ({ ...prev, busy: false }));
    }
  }, []);

  const sendTestPush = useCallback(async () => {
    setStatus((prev) => ({ ...prev, busy: true, error: null, lastSentMessage: null }));
    try {
      const res = await fetch('/api/push/test', { method: 'POST' });
      const data = (await res.json()) as { ok?: boolean; sent?: number; total?: number };
      if (!res.ok || !data.ok) {
        setStatus((prev) => ({
          ...prev,
          busy: false,
          error: data.total === 0 ? 'فعّل الإشعارات أولاً قبل إرسال اختبار.' : 'تعذر إرسال الإشعار التجريبي.',
        }));
        return;
      }
      setStatus((prev) => ({
        ...prev,
        busy: false,
        lastSentMessage: `تم إرسال إشعار الخلفية بنجاح (${data.sent}/${data.total}).`,
      }));
    } catch {
      setStatus((prev) => ({
        ...prev,
        busy: false,
        error: 'حدث خطأ أثناء إرسال الإشعار التجريبي.',
      }));
    }
  }, []);

  return {
    status,
    subscribe,
    unsubscribe,
    sendTestPush,
    refreshStatus,
  };
}
