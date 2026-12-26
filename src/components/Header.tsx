import { Plus } from 'lucide-react';

export type WorkspaceMode = 'chat' | 'web';

interface HeaderProps {
  mode: WorkspaceMode;
  onModeChange: (mode: WorkspaceMode) => void;
  onNewConversation: () => void;
  hiddenTargets?: string[];
}

export function Header({
  mode,
  onModeChange,
  onNewConversation,
  hiddenTargets = [],
}: HeaderProps) {
  const hideBrand = hiddenTargets.includes('brand_title');
  const hideNav = hiddenTargets.includes('header_nav');
  const hideNewBtn = hiddenTargets.includes('new_chat_btn');
  return (
    <header
      data-nawa-el="app-header"
      className="border-b border-slate-200 bg-white/95 backdrop-blur-sm dark:border-slate-800 dark:bg-slate-900/95"
    >
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6 sm:gap-8">
        {/* Zone 1: Single text element brand wordmark */}
        {!hideBrand ? (
          <span
            data-testid="brand-title"
            data-nawa-el="header-brand-title"
            className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
          >
            نواة
          </span>
        ) : (
          <span />
        )}

        {/* Zone 2: Clean single-line mode links */}
        {!hideNav ? (
          <nav
            aria-label="أوضاع العمل"
            data-nawa-el="header-nav"
            className="flex items-center gap-5 text-sm font-medium"
          >
            <button
              type="button"
              data-nawa-el="header-tab-chat"
              onClick={() => onModeChange('chat')}
              aria-current={mode === 'chat' ? 'page' : undefined}
              className={`relative py-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-teal-700 ${
                mode === 'chat'
                  ? 'text-slate-900 dark:text-slate-100 font-semibold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              المحادثة
              {mode === 'chat' && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 -bottom-3.25 h-0.5 bg-teal-700"
                />
              )}
            </button>

            <button
              type="button"
              data-nawa-el="header-tab-web"
              onClick={() => onModeChange('web')}
              aria-current={mode === 'web' ? 'page' : undefined}
              className={`relative py-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-700 ${
                mode === 'web'
                  ? 'text-slate-900 dark:text-slate-100 font-semibold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              التعلّم من الويب
              {mode === 'web' && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 -bottom-3.25 h-0.5 bg-blue-700"
                />
              )}
            </button>
          </nav>
        ) : (
          <div />
        )}

        {/* Zone 3: Primary action button for starting a new conversation */}
        {!hideNewBtn ? (
          <div className="shrink-0">
            <button
              type="button"
              onClick={onNewConversation}
              data-testid="new-chat-header-btn"
              data-nawa-el="header-new-chat-btn"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs sm:text-sm font-medium text-white transition-colors hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>محادثة جديدة</span>
            </button>
          </div>
        ) : (
          <div />
        )}
      </div>
    </header>
  );
}
