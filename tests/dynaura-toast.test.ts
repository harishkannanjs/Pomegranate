import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  showToast,
  showWarningToast,
  showInfoToast,
  showLoadingToast,
  dynaura,
} from '../src/lib/toast';

describe('Dynaura Dynamic Island Toast Integration', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('Toast Helper Layer (src/lib/toast.ts)', () => {
    it('dispatches success toast when isError is false', () => {
      const spy = vi.spyOn(dynaura, 'success').mockReturnValue('toast-1');
      const id = showToast('Saved changes');
      expect(spy).toHaveBeenCalledWith({ title: 'Saved changes' });
      expect(id).toBe('toast-1');
    });

    it('dispatches error toast when isError is true', () => {
      const spy = vi.spyOn(dynaura, 'error').mockReturnValue('toast-2');
      const id = showToast('Save failed', true);
      expect(spy).toHaveBeenCalledWith({ title: 'Save failed' });
      expect(id).toBe('toast-2');
    });

    it('dispatches warning toast via showWarningToast', () => {
      const spy = vi.spyOn(dynaura, 'warning').mockReturnValue('toast-w');
      const id = showWarningToast('Check frontmatter');
      expect(spy).toHaveBeenCalledWith({ title: 'Check frontmatter' });
      expect(id).toBe('toast-w');
    });

    it('dispatches info toast via showInfoToast', () => {
      const spy = vi.spyOn(dynaura, 'info').mockReturnValue('toast-3');
      const id = showInfoToast('Processing in background');
      expect(spy).toHaveBeenCalledWith({ title: 'Processing in background' });
      expect(id).toBe('toast-3');
    });

    it('dispatches loading toast via showLoadingToast', () => {
      const spy = vi.spyOn(dynaura, 'loading').mockReturnValue('toast-4');
      const id = showLoadingToast('Uploading asset...');
      expect(spy).toHaveBeenCalledWith({ title: 'Uploading asset...' });
      expect(id).toBe('toast-4');
    });

    it('forwards optional ToastOptions to dynaura methods', () => {
      const spy = vi.spyOn(dynaura, 'success').mockReturnValue('toast-5');
      showToast('Completed', false, {
        description: 'Asset uploaded to public/',
        duration: 5000,
      });
      expect(spy).toHaveBeenCalledWith({
        title: 'Completed',
        description: 'Asset uploaded to public/',
        duration: 5000,
      });
    });
  });

  describe('Component & Layout Contracts', () => {
    it('mounts Toaster component inside BaseLayout.astro', () => {
      const baseLayoutSource = fs.readFileSync(
        path.resolve(process.cwd(), 'src/layouts/BaseLayout.astro'),
        'utf-8'
      );
      expect(baseLayoutSource).toContain("import Toaster from '@/components/Toaster.astro'");
      expect(baseLayoutSource).toContain('<Toaster />');
    });

    it('Toaster.astro imports dynaura/styles-no-font.css and delegates mounting to ensureToaster', () => {
      const toasterSource = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/Toaster.astro'),
        'utf-8'
      );
      const toastLibSource = fs.readFileSync(
        path.resolve(process.cwd(), 'src/lib/toast.ts'),
        'utf-8'
      );
      expect(toasterSource).toContain("import 'dynaura/styles-no-font.css'");
      expect(toasterSource).toContain('ensureToaster()');
      expect(toastLibSource).toContain('import { createToaster, dynaura');
      expect(toastLibSource).toContain('window.dynaura = dynaura');
      expect(toastLibSource).toContain("position: 'top'");
    });

    it('preserves highlighter-toast DOM anchor cleanly hidden and routes to dynaura', () => {
      const hlSource = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/Highlighter.astro'),
        'utf-8'
      );
      expect(hlSource).toContain('id="highlighter-toast"');
      expect(hlSource).toContain('id="highlighter-toast-msg"');
      expect(hlSource).toContain('ensureToaster()');
      expect(hlSource).toContain('dynaura.error(message)');
      expect(hlSource).toContain('dynaura.success(message)');
    });

    it('preserves profile-toast DOM anchor cleanly hidden and routes to window.dynaura', () => {
      const profileSource = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/ProfileEditor.astro'),
        'utf-8'
      );
      expect(profileSource).toContain('id="profile-toast"');
      expect(profileSource).toContain('id="profile-toast-msg"');
      expect(profileSource).toContain('window.dynaura');
    });

    it('routes all FileUploadTab notifications (setAlert, progress, save toast) solely via dynaura without unhiding top banners', () => {
      const uploadSource = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/dashboard/FileUploadTab.astro'),
        'utf-8'
      );
      expect(uploadSource).toContain('id="upload-toast-notification"');
      expect(uploadSource).toContain('id="upload-toast-view-link"');
      expect(uploadSource).toContain('id="upload-toast-dismiss-btn"');
      expect(uploadSource).toContain('id="upload-alert-banner"');
      expect(uploadSource).toContain('showUploadToast');
      expect(uploadSource).toContain('ensureToaster()');
      expect(uploadSource).toContain('dynaura.loading(');
      expect(uploadSource).toContain('dynaura.update(');
      expect(uploadSource).not.toContain("alertBanner.classList.remove('hidden'");
      expect(uploadSource).not.toContain("uploadToast.classList.remove('hidden'");
    });

    it('routes SettingsTab notify strictly via dynaura without showing settings-status-banner or upload-alert-banner', () => {
      const settingsSource = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/dashboard/SettingsTab.astro'),
        'utf-8'
      );
      expect(settingsSource).toContain('id="settings-status-banner"');
      expect(settingsSource).toContain('ensureToaster()');
      expect(settingsSource).not.toContain("statusBanner.classList.remove('hidden'");
      expect(settingsSource).not.toContain("uploadAlertBanner.classList.remove('hidden'");
    });
  });

  describe('Theme Tokens, Length Adaptation & Box-Shadow Rules', () => {
    it('defines dynaura theme mappings, box-shadow overrides, and length-adapting rules in global.css', () => {
      const globalCss = fs.readFileSync(
        path.resolve(process.cwd(), 'src/styles/global.css'),
        'utf-8'
      );
      expect(globalCss).toContain('.dynaura-root');
      expect(globalCss).toContain('--dynaura-bg: var(--read-bg-surface-raised');
      expect(globalCss).toContain('--dynaura-fg: var(--read-text-primary');
      expect(globalCss).toContain('--dynaura-ring: var(--read-border-strong');
      expect(globalCss).toContain('--dynaura-success: var(--chrome-success');
      expect(globalCss).toContain('--dynaura-error: var(--chrome-danger');
      expect(globalCss).toContain('--dynaura-info: var(--read-accent');
      expect(globalCss).toContain('box-shadow: revert !important');
      expect(globalCss).toContain('max-width: min(760px, 92vw)');
      expect(globalCss).toContain('overflow-wrap: anywhere');
    });
  });
});
