import { sanitizeCssSelector, type UiElementBehavior } from './uiControl';

export interface ElementInteractionCallbacks {
  onCommitBehavior: (patch: Partial<UiElementBehavior> & { selector: string }) => void;
}

const HANDLE_ATTR = 'data-nawa-drag-handle';

function isEditableElement(el: Element): boolean {
  const tag = el.tagName;
  return tag === 'TEXTAREA' || tag === 'INPUT' || (el instanceof HTMLElement && el.isContentEditable);
}

/**
 * Installs touch-safe & mouse-safe pointer dragging and live resizing on every element
 * configured with `draggable: true` or `resizable: true` inside `elementBehaviors`.
 * Persists final offsets and dimensions back to Nawa's server-saved UI state files.
 */
export function attachElementInteractions(
  behaviors: UiElementBehavior[],
  callbacks: ElementInteractionCallbacks
): () => void {
  if (typeof document === 'undefined' || !Array.isArray(behaviors) || behaviors.length === 0) {
    return () => {};
  }

  const cleanups: Array<() => void> = [];
  const createdHandles: HTMLElement[] = [];

  for (const b of behaviors) {
    const sel = sanitizeCssSelector(b.selector);
    if (!sel) continue;
    if (!b.draggable && !b.resizable) continue;

    let nodes: NodeListOf<Element>;
    try {
      nodes = document.querySelectorAll(sel);
    } catch {
      continue;
    }

    nodes.forEach((rawEl) => {
      if (!(rawEl instanceof HTMLElement)) return;
      const el = rawEl;
      let curX = b.offsetX ?? 0;
      let curY = b.offsetY ?? 0;

      if (b.draggable) {
        const editable = isEditableElement(el);

        // For textareas/inputs, attach a dedicated compact floating drag-grip button
        // so the user can STILL tap/type normally while dragging the box anywhere on screen.
        let dragTarget: HTMLElement = el;
        let positionSyncCleanup: (() => void) | null = null;

        if (editable) {
          const handle = document.createElement('button');
          handle.type = 'button';
          handle.setAttribute(HANDLE_ATTR, sel);
          handle.setAttribute('aria-label', 'اسحب لتحريك العنصر');
          handle.title = 'اسحب لتحريك العنصر';
          handle.textContent = '⠿';
          handle.style.position = 'fixed';
          handle.style.zIndex = '60';
          handle.style.width = '28px';
          handle.style.height = '22px';
          handle.style.borderRadius = '8px';
          handle.style.border = '1px solid #cbd5e1';
          handle.style.background = 'rgba(255,255,255,0.95)';
          handle.style.color = '#0f766e';
          handle.style.fontSize = '14px';
          handle.style.lineHeight = '1';
          handle.style.display = 'inline-flex';
          handle.style.alignItems = 'center';
          handle.style.justifyContent = 'center';
          handle.style.cursor = 'grab';
          handle.style.touchAction = 'none';
          handle.style.boxShadow = '0 2px 6px rgba(15,23,42,0.14)';
          handle.style.userSelect = 'none';

          const syncHandlePos = () => {
            if (!el.isConnected) return;
            const rect = el.getBoundingClientRect();
            handle.style.top = `${Math.max(4, Math.round(rect.top - 14))}px`;
            handle.style.left = `${Math.max(4, Math.round(rect.left + 8))}px`;
          };
          syncHandlePos();
          document.body.appendChild(handle);
          createdHandles.push(handle);
          dragTarget = handle;

          const rafScroll = () => syncHandlePos();
          window.addEventListener('resize', rafScroll);
          window.addEventListener('scroll', rafScroll, true);
          positionSyncCleanup = () => {
            window.removeEventListener('resize', rafScroll);
            window.removeEventListener('scroll', rafScroll, true);
          };
          cleanups.push(() => {
            positionSyncCleanup?.();
            handle.remove();
          });
        } else {
          el.style.touchAction = 'none';
          el.style.cursor = 'grab';
          cleanups.push(() => {
            el.style.touchAction = '';
            el.style.cursor = '';
          });
        }

        let activePointerId: number | null = null;
        let startClientX = 0;
        let startClientY = 0;
        let startOffX = curX;
        let startOffY = curY;
        let moved = false;

        const onPointerDown = (e: PointerEvent) => {
          // Don't hijack clicks on inner editable inputs when dragging a container wrapper
          if (!editable && e.target instanceof Element && e.target !== el) {
            if (isEditableElement(e.target)) return;
          }
          if (e.button !== 0 && e.pointerType === 'mouse') return;
          activePointerId = e.pointerId;
          startClientX = e.clientX;
          startClientY = e.clientY;
          startOffX = curX;
          startOffY = curY;
          moved = false;
          dragTarget.style.cursor = 'grabbing';
          try {
            dragTarget.setPointerCapture(e.pointerId);
          } catch {
            /* ignore */
          }
        };

        const onPointerMove = (e: PointerEvent) => {
          if (activePointerId !== e.pointerId) return;
          const dx = e.clientX - startClientX;
          const dy = e.clientY - startClientY;
          if (!moved && Math.hypot(dx, dy) < 6) return;
          moved = true;
          e.preventDefault();
          curX = Math.max(-2000, Math.min(2000, Math.round(startOffX + dx)));
          curY = Math.max(-2000, Math.min(2000, Math.round(startOffY + dy)));
          el.style.translate = `${curX}px ${curY}px`;
          if (editable) {
            const rect = el.getBoundingClientRect();
            dragTarget.style.top = `${Math.max(4, Math.round(rect.top - 14))}px`;
            dragTarget.style.left = `${Math.max(4, Math.round(rect.left + 8))}px`;
          }
        };

        const finishDrag = (e: PointerEvent) => {
          if (activePointerId !== e.pointerId) return;
          activePointerId = null;
          dragTarget.style.cursor = 'grab';
          try {
            dragTarget.releasePointerCapture(e.pointerId);
          } catch {
            /* ignore */
          }
          if (moved) {
            const preventClickOnce = (ev: MouseEvent) => {
              ev.preventDefault();
              ev.stopPropagation();
            };
            dragTarget.addEventListener('click', preventClickOnce, { capture: true, once: true });
            window.setTimeout(() => {
              dragTarget.removeEventListener('click', preventClickOnce, { capture: true });
            }, 80);
            callbacks.onCommitBehavior({ selector: sel, offsetX: curX, offsetY: curY });
          }
        };

        dragTarget.addEventListener('pointerdown', onPointerDown);
        dragTarget.addEventListener('pointermove', onPointerMove);
        dragTarget.addEventListener('pointerup', finishDrag);
        dragTarget.addEventListener('pointercancel', finishDrag);

        cleanups.push(() => {
          dragTarget.removeEventListener('pointerdown', onPointerDown);
          dragTarget.removeEventListener('pointermove', onPointerMove);
          dragTarget.removeEventListener('pointerup', finishDrag);
          dragTarget.removeEventListener('pointercancel', finishDrag);
        });
      }

      if (b.resizable && typeof ResizeObserver !== 'undefined') {
        let initialW = Math.round(el.getBoundingClientRect().width);
        let initialH = Math.round(el.getBoundingClientRect().height);
        let saveTimer: number | null = null;
        let isDraggingResize = false;

        const onDown = () => {
          isDraggingResize = true;
        };
        const onUp = () => {
          window.setTimeout(() => {
            isDraggingResize = false;
          }, 120);
        };
        el.addEventListener('pointerdown', onDown);
        window.addEventListener('pointerup', onUp);

        const ro = new ResizeObserver((entries) => {
          if (!isDraggingResize) return;
          const entry = entries[0];
          if (!entry) return;
          const rect = el.getBoundingClientRect();
          const w = Math.round(rect.width);
          const h = Math.round(rect.height);
          if (Math.abs(w - initialW) < 4 && Math.abs(h - initialH) < 4) return;
          initialW = w;
          initialH = h;
          if (saveTimer) window.clearTimeout(saveTimer);
          saveTimer = window.setTimeout(() => {
            callbacks.onCommitBehavior({
              selector: sel,
              widthPx: Math.max(24, Math.min(1600, w)),
              heightPx: Math.max(24, Math.min(1200, h)),
            });
          }, 220);
        });
        ro.observe(el);

        cleanups.push(() => {
          if (saveTimer) window.clearTimeout(saveTimer);
          el.removeEventListener('pointerdown', onDown);
          window.removeEventListener('pointerup', onUp);
          ro.disconnect();
        });
      }
    });
  }

  return () => {
    for (const fn of cleanups) {
      try {
        fn();
      } catch {
        /* ignore cleanup errors */
      }
    }
    for (const h of createdHandles) {
      h.remove();
    }
  };
}
