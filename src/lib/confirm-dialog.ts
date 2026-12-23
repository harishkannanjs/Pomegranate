export type ConfirmDialogVariant = 'danger' | 'warning' | 'accent';

export interface ConfirmDialogOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: ConfirmDialogVariant;
  detail?: string;
  detailLabel?: string;
}

const ICONS: Record<ConfirmDialogVariant, string> = {
  danger: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>`,
  warning: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
  accent: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`,
};

const CLOSE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;

let activeCleanup: (() => void) | null = null;

/**
 * Displays a modern, accessible, theme-dynamic confirmation modal and resolves
 * to true if confirmed or false if cancelled/dismissed.
 */
export function showConfirmDialog(options: ConfirmDialogOptions): Promise<boolean> {
  if (typeof document === 'undefined') {
    return Promise.resolve(false);
  }

  // Close any stale instance cleanly
  if (activeCleanup) {
    activeCleanup();
  }

  const {
    title,
    message,
    confirmLabel = 'Confirm',
    cancelLabel = 'Cancel',
    variant = 'danger',
    detail,
    detailLabel,
  } = options;

  return new Promise<boolean>((resolve) => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;

    const backdrop = document.createElement('div');
    backdrop.id = 'pg-global-confirm-dialog';
    backdrop.className =
      'pg-modal-backdrop fixed inset-0 z-[10000] flex items-center justify-center p-4 sm:p-6';
    backdrop.setAttribute('role', 'alertdialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'pg-confirm-title');
    backdrop.setAttribute('aria-describedby', 'pg-confirm-desc');

    const panel = document.createElement('div');
    panel.className = 'pg-modal-panel w-full max-w-md flex flex-col';

    // Header
    const header = document.createElement('div');
    header.className = 'pg-modal-header';

    const headerLeft = document.createElement('div');
    headerLeft.className = 'flex items-start gap-3.5 min-w-0';

    const iconWrap = document.createElement('div');
    iconWrap.className = `pg-modal-icon pg-modal-icon--${variant}`;
    iconWrap.innerHTML = ICONS[variant];

    const titleWrap = document.createElement('div');
    titleWrap.className = 'min-w-0 pt-0.5 space-y-1';

    const titleEl = document.createElement('h3');
    titleEl.id = 'pg-confirm-title';
    titleEl.className = 'text-[15px] font-bold leading-snug text-read-text-primary';
    titleEl.textContent = title;

    const descEl = document.createElement('p');
    descEl.id = 'pg-confirm-desc';
    descEl.className = 'text-[12.5px] leading-relaxed text-read-text-secondary';
    descEl.textContent = message;

    titleWrap.appendChild(titleEl);
    titleWrap.appendChild(descEl);
    headerLeft.appendChild(iconWrap);
    headerLeft.appendChild(titleWrap);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'pg-modal-close';
    closeBtn.setAttribute('aria-label', 'Close dialog');
    closeBtn.innerHTML = CLOSE_SVG;

    header.appendChild(headerLeft);
    header.appendChild(closeBtn);
    panel.appendChild(header);

    // Optional detail card
    if (detail) {
      const body = document.createElement('div');
      body.className = 'px-5 pb-4';

      const card = document.createElement('div');
      card.className = 'pg-modal-card px-3.5 py-2.5 text-[11.5px] space-y-1';

      if (detailLabel) {
        const lbl = document.createElement('div');
        lbl.className = 'text-[10.5px] font-medium text-read-text-tertiary';
        lbl.textContent = detailLabel;
        card.appendChild(lbl);
      }

      const detailEl = document.createElement('div');
      detailEl.className = 'text-read-text-primary break-all font-medium';
      detailEl.textContent = detail;
      card.appendChild(detailEl);

      body.appendChild(card);
      panel.appendChild(body);
    }

    // Footer
    const footer = document.createElement('div');
    footer.className = 'pg-modal-footer';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'pg-btn pg-btn-secondary';
    cancelBtn.textContent = cancelLabel;

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className =
      variant === 'danger' ? 'pg-btn pg-btn-danger' : 'pg-btn pg-btn-primary';
    confirmBtn.textContent = confirmLabel;

    footer.appendChild(cancelBtn);
    footer.appendChild(confirmBtn);
    panel.appendChild(footer);
    backdrop.appendChild(panel);
    document.body.appendChild(backdrop);
    document.body.style.overflow = 'hidden';

    let settled = false;

    const cleanup = () => {
      document.removeEventListener('keydown', onKeyDown, true);
      backdrop.remove();
      document.body.style.overflow = previousOverflow;
      if (activeCleanup === cleanup) {
        activeCleanup = null;
      }
      if (previousFocus && typeof previousFocus.focus === 'function' && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };

    const settle = (value: boolean) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        settle(false);
        return;
      }
      if (e.key === 'Tab') {
        const focusable = [closeBtn, cancelBtn, confirmBtn];
        const idx = focusable.indexOf(document.activeElement as HTMLButtonElement);
        if (e.shiftKey) {
          if (idx <= 0) {
            e.preventDefault();
            focusable[focusable.length - 1].focus();
          }
        } else if (idx === focusable.length - 1) {
          e.preventDefault();
          focusable[0].focus();
        }
      }
    };

    activeCleanup = () => settle(false);

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) settle(false);
    });
    closeBtn.addEventListener('click', () => settle(false));
    cancelBtn.addEventListener('click', () => settle(false));
    confirmBtn.addEventListener('click', () => settle(true));
    document.addEventListener('keydown', onKeyDown, true);

    // Focus safe action by default for destructive prompts, primary for non-destructive
    requestAnimationFrame(() => {
      if (variant === 'danger') {
        cancelBtn.focus();
      } else {
        confirmBtn.focus();
      }
    });
  });
}
