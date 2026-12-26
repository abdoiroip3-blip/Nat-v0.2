import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  EyeOff,
  Lock,
  LockOpen,
  MessageSquare,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { Conversation } from '../utils/conversations';

interface ConversationsSidebarProps {
  conversations: Conversation[];
  activeId: string;
  unlockedIds: string[];
  onSelect: (id: string) => void;
  onNewConversation: () => void;
  onTogglePin: (id: string) => void;
  onRename: (id: string, newTitle: string) => void;
  onToggleHide: (id: string) => void;
  onLockConversation: (id: string, rawCode: string) => Promise<void>;
  onRemoveLock: (id: string, rawCode: string) => Promise<boolean>;
  onVerifyLockForDelete: (id: string, rawCode: string) => Promise<boolean>;
  onDelete: (id: string, lockVerified?: boolean) => void;
  isMobileOpen: boolean;
  onCloseMobile: () => void;
}

function formatUpdatedAt(ts: number): string {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

export function ConversationsSidebar({
  conversations,
  activeId,
  unlockedIds,
  onSelect,
  onNewConversation,
  onTogglePin,
  onRename,
  onToggleHide,
  onLockConversation,
  onRemoveLock,
  onVerifyLockForDelete,
  onDelete,
  isMobileOpen,
  onCloseMobile,
}: ConversationsSidebarProps) {
  const [menuConvId, setMenuConvId] = useState<string | null>(null);
  const [dialogMode, setDialogMode] = useState<
    'actions' | 'rename' | 'setLock' | 'removeLock' | 'confirmDelete'
  >('actions');
  const [renameDraft, setRenameDraft] = useState('');
  const [lockCodeDraft, setLockCodeDraft] = useState('');
  const [deleteLockDraft, setDeleteLockDraft] = useState('');
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [isSubmittingDialog, setIsSubmittingDialog] = useState(false);

  const holdTimerRef = useRef<number | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressOpenedRef = useRef(false);

  const menuConversation = menuConvId
    ? conversations.find((c) => c.id === menuConvId) ?? null
    : null;

  useEffect(() => {
    if (menuConvId && !menuConversation) {
      setMenuConvId(null);
    }
  }, [menuConvId, menuConversation]);

  const clearHoldTimer = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    pointerStartRef.current = null;
  };

  const openMenuFor = (conv: Conversation) => {
    setMenuConvId(conv.id);
    setDialogMode('actions');
    setRenameDraft(conv.title);
    setLockCodeDraft('');
    setDeleteLockDraft('');
    setDialogError(null);
  };

  const closeMenu = () => {
    setMenuConvId(null);
    setDialogMode('actions');
    setLockCodeDraft('');
    setDeleteLockDraft('');
    setDialogError(null);
    setIsSubmittingDialog(false);
  };

  const visibleCount = conversations.filter((c) => !c.isHidden).length;

  const listContent = (
    <div className="flex h-full flex-col bg-white">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3.5">
        <div className="flex items-center gap-2">
          <MessageSquare
            className="h-4 w-4 text-teal-700 shrink-0"
            aria-hidden="true"
          />
          <h2 data-nawa-el="sidebar-title" className="text-sm font-bold text-slate-900">المحادثات</h2>
          <span className="font-mono-tabular text-xs font-medium text-slate-500">
            ({visibleCount})
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            data-nawa-el="sidebar-new-chat-btn"
            onClick={() => {
              onNewConversation();
              onCloseMobile();
            }}
            aria-label="بدء محادثة جديدة"
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>جديدة</span>
          </button>

          <button
            type="button"
            data-nawa-el="sidebar-close-btn"
            onClick={onCloseMobile}
            aria-label="إغلاق قائمة المحادثات"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 lg:hidden"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <p data-nawa-el="sidebar-hint" className="border-b border-slate-100 px-4 py-1.5 text-[11px] text-slate-400">
        اضغط مطوّلاً على أي محادثة للتثبيت أو القفل أو التعديل أو الإخفاء أو الحذف
      </p>

      <nav
        aria-label="قائمة المحادثات"
        data-nawa-el="sidebar-list"
        className="flex-1 overflow-y-auto p-2.5"
      >
        <ul className="space-y-1.5">
          {conversations.map((conv) => {
            if (conv.isHidden) {
              return (
                <li key={conv.id} data-testid={`hidden-conv-slot-${conv.id}`}>
                  <button
                    type="button"
                    data-testid="unhide-conversation-btn"
                    onClick={() => onToggleHide(conv.id)}
                    aria-label="إظهار المحادثة المخفية"
                    title="اضغط لإرجاع المحادثة"
                    className="flex w-full items-center justify-between rounded-xl border border-dashed border-slate-200 bg-slate-50/80 px-3 py-2 text-xs text-slate-500 transition-colors hover:border-teal-600/40 hover:bg-teal-50/50 hover:text-teal-800"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <ChevronLeft
                        className="h-4 w-4 text-teal-700 shrink-0"
                        aria-hidden="true"
                      />
                      <span>إظهار المحادثة</span>
                    </span>
                    <ChevronLeft
                      className="h-3.5 w-3.5 text-slate-400 shrink-0"
                      aria-hidden="true"
                    />
                  </button>
                </li>
              );
            }

            const isActive = conv.id === activeId;
            const isLockedClosed = Boolean(
              conv.isLocked && !unlockedIds.includes(conv.id)
            );
            return (
              <li key={conv.id}>
                <button
                  type="button"
                  data-testid={`conversation-item-${conv.id}`}
                  onPointerDown={(e) => {
                    if (e.button !== 0 && e.pointerType === 'mouse') return;
                    clearHoldTimer();
                    longPressOpenedRef.current = false;
                    pointerStartRef.current = { x: e.clientX, y: e.clientY };
                    holdTimerRef.current = window.setTimeout(() => {
                      longPressOpenedRef.current = true;
                      openMenuFor(conv);
                    }, 480);
                  }}
                  onPointerMove={(e) => {
                    if (!pointerStartRef.current) return;
                    const dx = Math.abs(e.clientX - pointerStartRef.current.x);
                    const dy = Math.abs(e.clientY - pointerStartRef.current.y);
                    if (dx > 8 || dy > 8) {
                      clearHoldTimer();
                    }
                  }}
                  onPointerUp={() => clearHoldTimer()}
                  onPointerCancel={() => clearHoldTimer()}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    clearHoldTimer();
                    openMenuFor(conv);
                  }}
                  onClick={() => {
                    if (longPressOpenedRef.current) {
                      longPressOpenedRef.current = false;
                      return;
                    }
                    onSelect(conv.id);
                    onCloseMobile();
                  }}
                  aria-current={isActive ? 'true' : undefined}
                  className={`w-full select-none rounded-xl px-3 py-2.5 text-right transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-teal-700 ${
                    isActive
                      ? 'border border-teal-700/25 bg-teal-50/70 text-slate-900'
                      : 'border border-transparent text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-semibold">{conv.title}</p>
                    <div className="flex items-center gap-1 shrink-0">
                      {conv.isLocked && (
                        <span
                          data-testid="locked-badge"
                          title="محادثة مقفلة"
                          className="inline-flex shrink-0 items-center text-amber-600"
                        >
                          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                      )}
                      {conv.isPinned && (
                        <span
                          data-testid="pinned-badge"
                          title="محادثة مثبّتة"
                          className="inline-flex shrink-0 items-center text-teal-700"
                        >
                          <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>
                      {isLockedClosed ? (
                        <span className="font-medium text-amber-700">
                          محادثة مقفلة
                        </span>
                      ) : (
                        <>
                          <span className="font-mono-tabular">
                            {conv.messages.length}
                          </span>{' '}
                          رسالة
                        </>
                      )}
                    </span>
                    <span className="font-mono-tabular">
                      {formatUpdatedAt(conv.updatedAt)}
                    </span>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );

  return (
    <>
      {/* Desktop persistent sidebar (right edge in RTL) */}
      <aside
        data-nawa-sidebar="desktop"
        className="hidden w-[var(--nawa-sidebar-w,18rem)] shrink-0 border-l border-slate-200 lg:block"
      >
        {listContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {isMobileOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-start bg-slate-900/35 backdrop-blur-[1px] lg:hidden"
          onClick={(e) => {
            if (e.target === e.currentTarget) onCloseMobile();
          }}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="قائمة المحادثات"
            className="h-full w-76 max-w-[85vw] border-l border-slate-200 bg-white shadow-xl"
          >
            {listContent}
          </aside>
        </div>
      )}

      {/* Long-press / Context Action Dialog */}
      {menuConversation && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeMenu();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            data-testid="conversation-context-menu"
            aria-label={`خيارات محادثة ${menuConversation.title}`}
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-slate-900">
                  {menuConversation.title}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {menuConversation.isPinned && (
                    <p className="text-[11px] font-medium text-teal-700">
                      مثبّتة في الأعلى
                    </p>
                  )}
                  {menuConversation.isLocked && (
                    <p className="text-[11px] font-medium text-amber-700">
                      مقفلة برمز
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={closeMenu}
                aria-label="إغلاق القائمة"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {dialogMode === 'actions' && (
              <div className="space-y-2">
                <button
                  type="button"
                  data-testid="conv-menu-pin-btn"
                  onClick={() => {
                    onTogglePin(menuConversation.id);
                    closeMenu();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-right text-sm font-medium text-slate-800 transition-colors hover:border-teal-600/40 hover:bg-teal-50/40"
                >
                  {menuConversation.isPinned ? (
                    <PinOff className="h-4 w-4 text-teal-700 shrink-0" aria-hidden="true" />
                  ) : (
                    <Pin className="h-4 w-4 text-teal-700 shrink-0" aria-hidden="true" />
                  )}
                  <span>
                    {menuConversation.isPinned
                      ? 'إلغاء تثبيت المحادثة'
                      : 'تثبيت المحادثة في الأعلى'}
                  </span>
                </button>

                {!menuConversation.isLocked ? (
                  <button
                    type="button"
                    data-testid="conv-menu-lock-btn"
                    onClick={() => {
                      setLockCodeDraft('');
                      setDialogError(null);
                      setDialogMode('setLock');
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-right text-sm font-medium text-slate-800 transition-colors hover:border-amber-600/40 hover:bg-amber-50/40"
                  >
                    <Lock className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
                    <span>قفل المحادثة</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="conv-menu-unlock-btn"
                    onClick={() => {
                      setLockCodeDraft('');
                      setDialogError(null);
                      setDialogMode('removeLock');
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50/60 px-3.5 py-2.5 text-right text-sm font-medium text-amber-800 transition-colors hover:bg-amber-100/80"
                  >
                    <LockOpen className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
                    <span>إلغاء قفل المحادثة</span>
                  </button>
                )}

                <button
                  type="button"
                  data-testid="conv-menu-rename-btn"
                  onClick={() => {
                    setRenameDraft(menuConversation.title);
                    setDialogError(null);
                    setDialogMode('rename');
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-right text-sm font-medium text-slate-800 transition-colors hover:border-teal-600/40 hover:bg-teal-50/40"
                >
                  <Pencil className="h-4 w-4 text-teal-700 shrink-0" aria-hidden="true" />
                  <span>تغيير اسم المحادثة</span>
                </button>

                <button
                  type="button"
                  data-testid="conv-menu-hide-btn"
                  onClick={() => {
                    onToggleHide(menuConversation.id);
                    closeMenu();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-right text-sm font-medium text-slate-800 transition-colors hover:border-slate-300 hover:bg-slate-50"
                >
                  <EyeOff className="h-4 w-4 text-slate-600 shrink-0" aria-hidden="true" />
                  <span>إخفاء المحادثة</span>
                </button>

                <div className="pt-1">
                  <button
                    type="button"
                    data-testid="conv-menu-delete-btn"
                    disabled={Boolean(menuConversation.isPinned)}
                    onClick={() => {
                      if (menuConversation.isPinned) return;
                      setDeleteLockDraft('');
                      setDialogError(null);
                      setDialogMode('confirmDelete');
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-right text-sm font-medium transition-colors ${
                      menuConversation.isPinned
                        ? 'cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400'
                        : 'border-red-200 bg-red-50/60 text-red-700 hover:bg-red-100/80'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      {menuConversation.isPinned || menuConversation.isLocked ? (
                        <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                      ) : (
                        <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                      )}
                      <span>حذف المحادثة</span>
                    </span>
                    {menuConversation.isPinned ? (
                      <span className="text-[11px] font-normal">
                        ألغِ التثبيت أولاً
                      </span>
                    ) : menuConversation.isLocked ? (
                      <span className="text-[11px] font-normal">
                        يتطلب الرمز
                      </span>
                    ) : null}
                  </button>
                </div>
              </div>
            )}

            {dialogMode === 'setLock' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const trimmed = lockCodeDraft.trim();
                  if (!trimmed) {
                    setDialogError('اكتب أي كلمة أو رمز أولاً.');
                    return;
                  }
                  setIsSubmittingDialog(true);
                  setDialogError(null);
                  try {
                    await onLockConversation(menuConversation.id, trimmed);
                    closeMenu();
                  } catch {
                    setDialogError('تعذر قفل المحادثة.');
                  } finally {
                    setIsSubmittingDialog(false);
                  }
                }}
                className="space-y-3"
              >
                <p className="text-xs leading-relaxed text-slate-600">
                  اكتب أي كلمة أو رمز تريد استخدامه لقفل هذه المحادثة؛ لن يتمكن أحد من فتحها أو حذفها إلا عند إدخاله.
                </p>
                <label className="block text-xs font-medium text-slate-700">
                  الرمز أو العبارة السرية:
                  <input
                    type="text"
                    autoFocus
                    data-testid="conv-lock-input"
                    value={lockCodeDraft}
                    onChange={(e) => {
                      setLockCodeDraft(e.target.value);
                      setDialogError(null);
                    }}
                    placeholder="اكتب أي شيء لقفل المحادثة..."
                    maxLength={80}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-amber-600 focus:bg-white focus:outline-none"
                    required
                  />
                </label>
                {dialogError && (
                  <p
                    data-testid="conv-lock-error"
                    className="text-xs font-medium text-red-600"
                  >
                    {dialogError}
                  </p>
                )}
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDialogError(null);
                      setDialogMode('actions');
                    }}
                    className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    رجوع
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingDialog}
                    data-testid="conv-lock-confirm-btn"
                    className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50"
                  >
                    تأكيد القفل
                  </button>
                </div>
              </form>
            )}

            {dialogMode === 'removeLock' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const trimmed = lockCodeDraft.trim();
                  if (!trimmed) {
                    setDialogError('أدخل الرمز أولاً.');
                    return;
                  }
                  setIsSubmittingDialog(true);
                  setDialogError(null);
                  try {
                    const ok = await onRemoveLock(menuConversation.id, trimmed);
                    if (ok) {
                      closeMenu();
                    } else {
                      setDialogError('الرمز غير صحيح. أدخل الرمز الصحيح لإلغاء القفل.');
                    }
                  } finally {
                    setIsSubmittingDialog(false);
                  }
                }}
                className="space-y-3"
              >
                <p className="text-xs leading-relaxed text-slate-600">
                  أدخل الرمز الذي قمت بتعيينه لإزالة القفل عن هذه المحادثة نهائياً.
                </p>
                <label className="block text-xs font-medium text-slate-700">
                  رمز القفل الحالي:
                  <input
                    type="text"
                    autoFocus
                    data-testid="conv-unlock-remove-input"
                    value={lockCodeDraft}
                    onChange={(e) => {
                      setLockCodeDraft(e.target.value);
                      setDialogError(null);
                    }}
                    placeholder="أدخل الرمز..."
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-amber-600 focus:bg-white focus:outline-none"
                    required
                  />
                </label>
                {dialogError && (
                  <p
                    data-testid="conv-lock-error"
                    className="text-xs font-medium text-red-600"
                  >
                    {dialogError}
                  </p>
                )}
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDialogError(null);
                      setDialogMode('actions');
                    }}
                    className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    رجوع
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingDialog}
                    data-testid="conv-unlock-remove-confirm-btn"
                    className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50"
                  >
                    تأكيد إلغاء القفل
                  </button>
                </div>
              </form>
            )}

            {dialogMode === 'rename' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = renameDraft.trim();
                  if (!trimmed) return;
                  onRename(menuConversation.id, trimmed);
                  closeMenu();
                }}
                className="space-y-3"
              >
                <label className="block text-xs font-medium text-slate-700">
                  الاسم الجديد للمحادثة:
                  <input
                    type="text"
                    autoFocus
                    data-testid="conv-rename-input"
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    maxLength={80}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:bg-white focus:outline-none"
                    required
                  />
                </label>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setDialogMode('actions')}
                    className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    رجوع
                  </button>
                  <button
                    type="submit"
                    data-testid="conv-rename-save-btn"
                    className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800"
                  >
                    حفظ الاسم
                  </button>
                </div>
              </form>
            )}

            {dialogMode === 'confirmDelete' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (menuConversation.isLocked) {
                    const trimmed = deleteLockDraft.trim();
                    if (!trimmed) {
                      setDialogError('أدخل رمز القفل أولاً لحذف المحادثة.');
                      return;
                    }
                    setIsSubmittingDialog(true);
                    setDialogError(null);
                    try {
                      const verified = await onVerifyLockForDelete(
                        menuConversation.id,
                        trimmed
                      );
                      if (!verified) {
                        setDialogError(
                          'الرمز غير صحيح، لا يمكن حذف هذه المحادثة المقفلة.'
                        );
                        return;
                      }
                      onDelete(menuConversation.id, true);
                      closeMenu();
                    } finally {
                      setIsSubmittingDialog(false);
                    }
                  } else {
                    onDelete(menuConversation.id, true);
                    closeMenu();
                  }
                }}
                className="space-y-3"
              >
                <p className="text-sm leading-relaxed text-slate-700">
                  هل أنت متأكد من حذف محادثة{' '}
                  <strong className="text-slate-900">
                    «{menuConversation.title}»
                  </strong>
                  ؟
                </p>
                {menuConversation.isLocked && (
                  <label className="block text-xs font-medium text-slate-700">
                    أدخل رمز قفل المحادثة للمتابعة بالحذف:
                    <input
                      type="text"
                      autoFocus
                      data-testid="conv-delete-lock-input"
                      value={deleteLockDraft}
                      onChange={(e) => {
                        setDeleteLockDraft(e.target.value);
                        setDialogError(null);
                      }}
                      placeholder="أدخل الرمز..."
                      className="mt-1.5 w-full rounded-xl border border-red-300 bg-red-50/40 px-3 py-2 text-sm text-slate-900 focus:border-red-600 focus:bg-white focus:outline-none"
                      required
                    />
                  </label>
                )}
                {dialogError && (
                  <p
                    data-testid="conv-lock-error"
                    className="text-xs font-medium text-red-600"
                  >
                    {dialogError}
                  </p>
                )}
                <p className="rounded-xl border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs leading-relaxed text-teal-800">
                  سيتم حذف المحادثة من القائمة مع بقاء كل ذاكرة نواة وما تعلّمته منها محفوظة بالكامل.
                </p>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDialogError(null);
                      setDialogMode('actions');
                    }}
                    className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingDialog}
                    data-testid="conv-confirm-delete-btn"
                    className="rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    تأكيد الحذف
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
