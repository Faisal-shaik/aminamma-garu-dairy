import { lazy } from 'react';

export const CHUNK_RECOVERY_STORAGE_KEY = 'agd_chunk_recovery_v1';
export const DEFAULT_UPDATE_CHECK_COOLDOWN_MS = 15000;
export const DEFAULT_PERIODIC_CHECK_MS = 5 * 60 * 1000;

/**
 * Detects Vite / Rollup / browser errors caused by stale hashed JS/CSS chunks after a new deployment.
 */
export function isChunkLoadError(err) {
  const msg = String(err?.message || err || '');
  return (
    err?.name === 'ChunkLoadError' ||
    /ChunkLoadError/i.test(msg) ||
    /Failed to fetch dynamically imported module/i.test(msg) ||
    /Importing a module script failed/i.test(msg) ||
    /error loading dynamically imported module/i.test(msg)
  );
}

/**
 * Attempts a single, loop-protected reload when a lazy route fails due to removed deployment assets.
 * Returns true if a reload was initiated, false if already attempted or offline.
 */
export function attemptChunkRecovery({
  storage = typeof window !== 'undefined' ? window.sessionStorage : null,
  navigatorObj = typeof navigator !== 'undefined' ? navigator : null,
  reloadFn = typeof window !== 'undefined' ? () => window.location.reload() : null,
} = {}) {
  if (navigatorObj && navigatorObj.onLine === false) {
    return false;
  }
  try {
    if (storage?.getItem(CHUNK_RECOVERY_STORAGE_KEY) === '1') {
      return false;
    }
    storage?.setItem(CHUNK_RECOVERY_STORAGE_KEY, '1');
  } catch {
    // Proceed cleanly even if sessionStorage is restricted in private browsing
  }
  if (typeof reloadFn === 'function') {
    reloadFn();
    return true;
  }
  return false;
}

/**
 * Clears the chunk-recovery flag after a healthy route load so future deployments can recover cleanly.
 */
export function clearChunkRecoveryFlag(
  storage = typeof window !== 'undefined' ? window.sessionStorage : null
) {
  try {
    storage?.removeItem(CHUNK_RECOVERY_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

/**
 * React.lazy wrapper that safely recovers once from stale dynamic chunk errors across deployments.
 */
export function lazyPage(importer, exportName) {
  return lazy(async () => {
    try {
      const mod = await importer();
      clearChunkRecoveryFlag();
      return { default: mod[exportName] };
    } catch (err) {
      if (isChunkLoadError(err)) {
        attemptChunkRecovery();
      }
      throw err;
    }
  });
}

/**
 * Returns true if the customer is in the middle of an active checkout or form submission
 * so updates never unexpectedly interrupt an in-flight transaction.
 */
export function isSensitiveTransactionRoute(pathname = '') {
  return pathname === '/checkout' || pathname.startsWith('/reset-password');
}

/**
 * Controlled PWA service-worker update manager for browsers and installed PWAs.
 * Supports startup, visibility resume, focus, pageshow (iOS/iPadOS BFCache),
 * online reconnect, and periodic checks without duplicate prompts or reload loops.
 */
export function createPwaUpdateManager({
  registerSWImpl,
  windowObj = typeof window !== 'undefined' ? window : null,
  documentObj = typeof document !== 'undefined' ? document : null,
  navigatorObj = typeof navigator !== 'undefined' ? navigator : null,
  onNeedRefresh,
  onOfflineReady,
  onCheckingChange,
  onError,
  checkCooldownMs = DEFAULT_UPDATE_CHECK_COOLDOWN_MS,
  periodicIntervalMs = DEFAULT_PERIODIC_CHECK_MS,
} = {}) {
  let registration = null;
  let updateSWFn = null;
  let started = false;
  let destroyed = false;
  let checking = false;
  let needRefreshNotified = false;
  let applying = false;
  let reloaded = false;
  let lastCheckAt = 0;
  let periodicTimer = null;
  let controllerCleanup = null;

  const setChecking = (val) => {
    checking = val;
    onCheckingChange?.(val);
  };

  const checkForUpdates = async ({ force = false } = {}) => {
    if (destroyed || !registration || typeof registration.update !== 'function') {
      return false;
    }
    if (navigatorObj && navigatorObj.onLine === false) {
      return false;
    }
    const now = Date.now();
    if (!force && (checking || now - lastCheckAt < checkCooldownMs)) {
      return false;
    }
    lastCheckAt = now;
    setChecking(true);
    try {
      await registration.update();
      return true;
    } catch (err) {
      onError?.(err);
      return false;
    } finally {
      setChecking(false);
    }
  };

  const safeReload = () => {
    if (reloaded || destroyed) return false;
    reloaded = true;
    try {
      windowObj?.location?.reload?.();
      return true;
    } catch {
      return false;
    }
  };

  const applyUpdate = async () => {
    if (applying || destroyed) return false;
    applying = true;

    const swContainer = navigatorObj?.serviceWorker;
    let fallbackTimer = null;

    const triggerReloadOnce = () => {
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      safeReload();
    };

    try {
      if (swContainer && typeof swContainer.addEventListener === 'function') {
        const handleControllerChange = () => {
          swContainer.removeEventListener('controllerchange', handleControllerChange);
          triggerReloadOnce();
        };
        swContainer.addEventListener('controllerchange', handleControllerChange);
        controllerCleanup = () =>
          swContainer.removeEventListener('controllerchange', handleControllerChange);
      }

      if (typeof updateSWFn === 'function') {
        await updateSWFn(true);
      } else if (registration?.waiting) {
        registration.waiting.postMessage({ type: 'SKIP_WAITING' });
      } else {
        triggerReloadOnce();
        return true;
      }

      // Graceful fallback if controllerchange event isn't fired by browser within 2.5s
      fallbackTimer = setTimeout(() => {
        triggerReloadOnce();
      }, 2500);
      return true;
    } catch (err) {
      applying = false;
      onError?.(err);
      return false;
    }
  };

  const handleVisibilityOrResume = () => {
    if (documentObj && documentObj.visibilityState === 'hidden') return;
    checkForUpdates();
  };

  const handleOnline = () => {
    checkForUpdates({ force: true });
  };

  const start = async () => {
    if (started || destroyed || typeof registerSWImpl !== 'function') return null;
    started = true;

    try {
      updateSWFn = registerSWImpl({
        immediate: true,
        onNeedRefresh() {
          if (destroyed || needRefreshNotified) return;
          needRefreshNotified = true;
          onNeedRefresh?.();
        },
        onOfflineReady() {
          if (destroyed) return;
          onOfflineReady?.();
        },
        onRegisteredSW(_swUrl, reg) {
          registration = reg || null;
          if (registration && !destroyed) {
            checkForUpdates({ force: true });
          }
        },
        onRegisterError(err) {
          onError?.(err);
        },
      });
    } catch (err) {
      onError?.(err);
    }

    if (documentObj?.addEventListener) {
      documentObj.addEventListener('visibilitychange', handleVisibilityOrResume);
    }
    if (windowObj?.addEventListener) {
      windowObj.addEventListener('focus', handleVisibilityOrResume);
      windowObj.addEventListener('pageshow', handleVisibilityOrResume);
      windowObj.addEventListener('online', handleOnline);
    }
    if (periodicIntervalMs > 0) {
      periodicTimer = setInterval(() => {
        if (!documentObj || documentObj.visibilityState !== 'hidden') {
          checkForUpdates();
        }
      }, periodicIntervalMs);
    }
    return registration;
  };

  const destroy = () => {
    destroyed = true;
    if (periodicTimer) {
      clearInterval(periodicTimer);
      periodicTimer = null;
    }
    controllerCleanup?.();
    controllerCleanup = null;
    if (documentObj?.removeEventListener) {
      documentObj.removeEventListener('visibilitychange', handleVisibilityOrResume);
    }
    if (windowObj?.removeEventListener) {
      windowObj.removeEventListener('focus', handleVisibilityOrResume);
      windowObj.removeEventListener('pageshow', handleVisibilityOrResume);
      windowObj.removeEventListener('online', handleOnline);
    }
  };

  return {
    start,
    destroy,
    checkForUpdates,
    applyUpdate,
    getState: () => ({
      started,
      needRefreshNotified,
      applying,
      reloaded,
      hasRegistration: Boolean(registration),
    }),
  };
}
