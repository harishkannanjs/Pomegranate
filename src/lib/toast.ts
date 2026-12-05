import { createToaster, dynaura, type ToastOptions, type ToasterHandle } from 'dynaura/vanilla';

export { dynaura, type ToastOptions, type ToasterHandle };

declare global {
  interface Window {
    dynaura?: typeof dynaura;
    __pomegranate_toaster?: ToasterHandle;
  }
}

/**
 * Ensures a single dynaura toaster is mounted to the current document.body,
 * cleaning up any detached instance across Astro View Transitions.
 */
export function ensureToaster(): ToasterHandle | undefined {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return undefined;
  }
  window.dynaura = dynaura;
  if (!document.querySelector('.dynaura-root')) {
    window.__pomegranate_toaster?.destroy?.();
    window.__pomegranate_toaster = createToaster({
      position: 'top',
      offset: 16,
    });
  }
  return window.__pomegranate_toaster;
}

export function showToast(message: string, isError = false, options?: Partial<ToastOptions>) {
  ensureToaster();
  if (isError) {
    return dynaura.error({ title: message, ...options });
  }
  return dynaura.success({ title: message, ...options });
}

export function showWarningToast(message: string, options?: Partial<ToastOptions>) {
  ensureToaster();
  return dynaura.warning({ title: message, ...options });
}

export function showInfoToast(message: string, options?: Partial<ToastOptions>) {
  ensureToaster();
  return dynaura.info({ title: message, ...options });
}

export function showLoadingToast(message: string, options?: Partial<ToastOptions>) {
  ensureToaster();
  return dynaura.loading({ title: message, ...options });
}
