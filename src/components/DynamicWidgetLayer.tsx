import { useEffect, useRef } from 'react';
import { Maximize2, Minimize2, X } from 'lucide-react';
import {
  buildSandboxedWidgetSrcDoc,
  type DynamicWidget,
  type WidgetPosition,
} from '../utils/dynamicWidgets';

interface DynamicWidgetLayerProps {
  widgets: DynamicWidget[];
  isDark: boolean;
  onMinimize: (id: string, minimized: boolean) => void;
  onRemove: (id: string) => void;
  onResizeHeight: (id: string, heightPx: number) => void;
  onWidgetNotify: (title: string, message: string) => void;
  onWidgetSendChat: (text: string) => void;
}

const POSITION_CLASSES: Record<WidgetPosition, string> = {
  'top-right': 'top-16 right-3',
  'top-left': 'top-16 left-3',
  'bottom-right': 'bottom-24 right-3',
  'bottom-left': 'bottom-24 left-3',
  'top-banner': 'top-16 left-1/2 -translate-x-1/2',
  'side-panel': 'top-20 left-3',
  'center-float': 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2',
};

function SandboxedWidgetCard({
  widget,
  isDark,
  onMinimize,
  onRemove,
  onResizeHeight,
  onWidgetNotify,
  onWidgetSendChat,
}: {
  widget: DynamicWidget;
  isDark: boolean;
  onMinimize: (id: string, minimized: boolean) => void;
  onRemove: (id: string) => void;
  onResizeHeight: (id: string, heightPx: number) => void;
  onWidgetNotify: (title: string, message: string) => void;
  onWidgetSendChat: (text: string) => void;
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as {
        source?: string;
        id?: string;
        type?: string;
        message?: string;
        title?: string;
        text?: string;
        heightPx?: number;
      };
      if (!data || data.source !== 'nawa-widget' || data.id !== widget.id) return;
      if (data.type === 'close') {
        onRemove(widget.id);
      } else if (data.type === 'notify' && data.message) {
        onWidgetNotify(data.title || widget.title, data.message);
      } else if (data.type === 'send_chat' && data.text) {
        onWidgetSendChat(data.text);
      } else if (data.type === 'resize' && typeof data.heightPx === 'number') {
        onResizeHeight(widget.id, Math.max(64, Math.min(620, Math.round(data.heightPx))));
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [widget.id, widget.title, onRemove, onWidgetNotify, onWidgetSendChat, onResizeHeight]);

  const srcDoc = buildSandboxedWidgetSrcDoc(widget, isDark);

  return (
    <div
      data-testid={`dynamic-widget-${widget.id}`}
      style={{
        width: widget.minimized ? 'auto' : `min(${widget.widthPx}px, calc(100vw - 24px))`,
      }}
      className={`fixed z-40 rounded-2xl border shadow-xl transition-all ${POSITION_CLASSES[widget.position]} ${
        isDark
          ? 'border-slate-700 bg-slate-900/95 text-slate-100'
          : 'border-slate-200 bg-white/95 text-slate-900'
      }`}
    >
      <div
        className={`flex items-center justify-between gap-2 px-3 py-1.5 text-xs font-semibold ${
          widget.minimized ? '' : 'border-b'
        } ${isDark ? 'border-slate-800' : 'border-slate-200'}`}
      >
        <span className="truncate max-w-[180px]">{widget.title}</span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onMinimize(widget.id, !widget.minimized)}
            aria-label={widget.minimized ? 'توسيع الأداة' : 'تصغير الأداة'}
            className={`rounded p-1 transition-colors ${
              isDark ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-slate-100 text-slate-500'
            }`}
          >
            {widget.minimized ? (
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => onRemove(widget.id)}
            aria-label="إزالة الأداة"
            className={`rounded p-1 transition-colors ${
              isDark ? 'hover:bg-rose-950/60 text-slate-300 hover:text-rose-300' : 'hover:bg-rose-50 text-slate-500 hover:text-rose-600'
            }`}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {!widget.minimized && (
        <iframe
          ref={iframeRef}
          title={widget.title}
          sandbox="allow-scripts"
          srcDoc={srcDoc}
          style={{
            width: '100%',
            height: `${Math.max(64, Math.min(620, widget.heightPx))}px`,
            border: '0',
            display: 'block',
          }}
          className="rounded-b-2xl"
        />
      )}
    </div>
  );
}

export function DynamicWidgetLayer({
  widgets,
  isDark,
  onMinimize,
  onRemove,
  onResizeHeight,
  onWidgetNotify,
  onWidgetSendChat,
}: DynamicWidgetLayerProps) {
  if (widgets.length === 0) return null;
  return (
    <>
      {widgets.map((widget) => (
        <SandboxedWidgetCard
          key={widget.id}
          widget={widget}
          isDark={isDark}
          onMinimize={onMinimize}
          onRemove={onRemove}
          onResizeHeight={onResizeHeight}
          onWidgetNotify={onWidgetNotify}
          onWidgetSendChat={onWidgetSendChat}
        />
      ))}
    </>
  );
}
