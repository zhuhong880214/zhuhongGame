interface WebkitDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface WebkitElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

interface LockableOrientation {
  lock?: (orientation: 'landscape' | 'landscape-primary' | 'portrait') => Promise<void>;
}

export function isFullscreen(): boolean {
  const doc = document as WebkitDocument;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
}

export function isStandaloneMode(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

export function isFullscreenSupported(): boolean {
  const el = document.documentElement as WebkitElement;
  return typeof el.requestFullscreen === 'function' || typeof el.webkitRequestFullscreen === 'function';
}

export function isIOSDevice(): boolean {
  const ua = navigator.userAgent || '';
  return /iP(hone|od|ad)/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/**
 * Requests browser fullscreen + landscape orientation lock where supported.
 * Returns a status string so the UI can show a helpful iOS Safari hint when unsupported.
 */
export async function requestFullscreenLandscape(): Promise<'entered' | 'unsupported' | 'failed'> {
  if (isFullscreen()) return 'entered';
  const el = document.documentElement as WebkitElement;
  try {
    if (typeof el.requestFullscreen === 'function') {
      await el.requestFullscreen({ navigationUI: 'hide' });
    } else if (typeof el.webkitRequestFullscreen === 'function') {
      await el.webkitRequestFullscreen();
    } else {
      return 'unsupported';
    }
    const orient = screen.orientation as LockableOrientation | undefined;
    if (orient && typeof orient.lock === 'function') {
      orient.lock('landscape').catch(() => {
        // Orientation lock is optional and denied on some desktop/mobile browsers
      });
    }
    return 'entered';
  } catch {
    return isIOSDevice() ? 'unsupported' : 'failed';
  }
}

export async function toggleFullscreen(): Promise<'entered' | 'exited' | 'unsupported' | 'failed'> {
  const doc = document as WebkitDocument;
  if (isFullscreen()) {
    try {
      if (typeof doc.exitFullscreen === 'function') {
        await doc.exitFullscreen();
      } else if (typeof doc.webkitExitFullscreen === 'function') {
        await doc.webkitExitFullscreen();
      }
      return 'exited';
    } catch {
      return 'failed';
    }
  }
  return requestFullscreenLandscape();
}
