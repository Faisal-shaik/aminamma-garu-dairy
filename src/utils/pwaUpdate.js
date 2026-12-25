import { lazy } from 'react';

export const CHUNK_RECOVERY_STORAGE_KEY = 'agd_chunk_recovery_v1';
export const AUTO_RELOAD_GUARD_KEY = 'agd_pwa_auto_reload_at_v1';
export const DEFAULT_UPDATE_CHECK_COOLDOWN_MS = 15000;
export const DEFAULT_AUTO_RELOAD_COOLDOWN_MS = 15000;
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
 * Promotes any waiting service worker first (with a bounded timeout) so the reload receives the updated HTML shell.
 * Returns true (or Promise<boolean> when checking async SW registration) if a reload was initiated.
 */
export function attemptChunkRecovery({
  storage = typeof window !== 'undefined' ? window.sessionStorage : null,
  navigatorObj = typeof navigator !== 'undefined' ? navigator : null,
  reloadFn = typeof window !== 'undefined' ? () => window.location.reload() : null,
  maxWaitMs = 400,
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

  const runReload = () => {
    if (typeof reloadFn === 'function') {
      reloadFn();
      return true;
    }
    return false;
  };

  const sw = navigatorObj?.serviceWorker;
  if (!sw || typeof sw.getRegistration !== 'function') {
    return runReload();
  }

  return (async () => {
    try {
      const reg = await Promise.race([
        Promise.resolve(sw.getRegistration()).catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), maxWaitMs)),
      ]);
      if (reg?.waiting && typeof reg.waiting.postMessage === 'function') {
        await new Promise((resolve) => {
          let settled = false;
          let timer = null;
          const finish = () => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            if (typeof sw.removeEventListener === 'function') {
              sw.removeEventListener('controllerchange', finish);
            }
            resolve();
          };
          if (typeof sw.addEventListener === 'function') {
            sw.addEventListener('controllerchange', finish);
          }
          timer = setTimeout(finish, maxWaitMs);
          try {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          } catch {
            finish();
          }
        });
      }
    } catch {
      // Fall through to safe bounded reload
    }
    return runReload();
  })();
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
        await attemptChunkRecovery();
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
 * Custom browser service-worker registration compatible with createPwaUpdateManager.
 * Avoids vite-plugin-pwa's `virtual:pwa-register` templates, whose built-in
 * `controlling` / `activated` listeners call `window.location.reload()` across all open tabs
 * without consulting active route guards (/checkout, /reset-password).
 */
export function registerCustomServiceWorker({
  swUrl = '/sw.js',
  scope = '/',
  navigatorObj = typeof navigator !== 'undefined' ? navigator : null,
  windowObj = typeof window !== 'undefined' ? window : null,
  isDev =
    typeof import.meta !== 'undefined' &&
    Boolean(import.meta.env?.DEV && !import.meta.env?.VITEST),
} = {}) {
  return (options = {}) => {
    const {
      immediate = false,
      onNeedRefresh,
      onOfflineReady,
      onRegistered,
      onRegisteredSW,
      onRegisterError,
    } = options;

    if (isDev || !navigatorObj?.serviceWorker?.register) {
      return async () => {};
    }

    const swContainer = navigatorObj.serviceWorker;
    let registration = null;
    let needRefreshCalled = false;
    let offlineReadyCalled = false;

    const notifyNeedRefresh = () => {
      if (needRefreshCalled) return;
      needRefreshCalled = true;
      onNeedRefresh?.();
    };

    const notifyOfflineReady = () => {
      if (offlineReadyCalled || needRefreshCalled) return;
      offlineReadyCalled = true;
      onOfflineReady?.();
    };

    const watchInstalling = (worker) => {
      if (!worker || typeof worker.addEventListener !== 'function') return;
      const onStateChange = () => {
        if (worker.state !== 'installed') return;
        worker.removeEventListener?.('statechange', onStateChange);
        if (swContainer.controller) {
          notifyNeedRefresh();
        } else {
          notifyOfflineReady();
        }
      };
      worker.addEventListener('statechange', onStateChange);
      if (worker.state === 'installed') {
        onStateChange();
      }
    };

    const registerNow = async () => {
      try {
        registration = await swContainer.register(swUrl, { scope });
        if (!registration) return registration;

        if (registration.waiting && swContainer.controller) {
          notifyNeedRefresh();
        }
        if (registration.installing) {
          watchInstalling(registration.installing);
        }
        registration.addEventListener?.('updatefound', () => {
          if (registration.installing) {
            watchInstalling(registration.installing);
          }
        });

        if (typeof onRegisteredSW === 'function') {
          onRegisteredSW(swUrl, registration);
        } else {
          onRegistered?.(registration);
        }
        return registration;
      } catch (err) {
        onRegisterError?.(err);
        return undefined;
      }
    };

    const readyState = typeof document !== 'undefined' ? document.readyState : 'complete';
    let registerPromise;
    if (!immediate && windowObj?.addEventListener && readyState !== 'complete') {
      registerPromise = new Promise((resolve) => {
        const onLoad = () => {
          windowObj.removeEventListener?.('load', onLoad);
          resolve(registerNow());
        };
        windowObj.addEventListener('load', onLoad);
      });
    } else {
      registerPromise = registerNow();
    }

    return async () => {
      await registerPromise;
      const currentReg =
        registration ||
        (typeof swContainer.getRegistration === 'function'
          ? await swContainer.getRegistration(swUrl)
          : null);
      const waiting = currentReg?.waiting;
      if (waiting && typeof waiting.postMessage === 'function') {
        waiting.postMessage({ type: 'SKIP_WAITING' });
      }
    };
  };
}

/**
 * Automatic & transaction-safe PWA service-worker update manager for browsers and installed PWAs.
 * Supports startup, visibility resume, focus, pageshow (iOS/iPadOS BFCache),
 * online reconnect, periodic checks, waiting-worker promotion, controllerchange reload,
 * sensitive-route deferral (/checkout, /reset-password), and reload-loop protection.
 */
export function createPwaUpdateManager({
  registerSWImpl,
  windowObj = typeof window !== 'undefined' ? window : null,
  documentObj = typeof document !== 'undefined' ? document : null,
  navigatorObj = typeof navigator !== 'undefined' ? navigator : null,
  storage = typeof window !== 'undefined' ? windowObj?.sessionStorage ?? window.sessionStorage : null,
  getPathname = () => windowObj?.location?.pathname || '',
  onNeedRefresh,
  onOfflineReady,
  onCheckingChange,
  onUpdateStateChange,
  onError,
  checkCooldownMs = DEFAULT_UPDATE_CHECK_COOLDOWN_MS,
  autoReloadCooldownMs = DEFAULT_AUTO_RELOAD_COOLDOWN_MS,
  autoReloadDelayMs = 0,
  periodicIntervalMs = DEFAULT_PERIODIC_CHECK_MS,
} = {}) {
  let registration = null;
  let updateSWFn = null;
  let started = false;
  let destroyed = false;
  let checking = false;
  let needRefreshNotified = false;
  let applying = false;
  let manualBypassRequested = false;
  let pendingDeferredUpdate = false;
  let controllerChangedWhileDeferred = false;
  let reloaded = false;
  let lastCheckAt = 0;
  let periodicTimer = null;
  let promotionTimer = null;
  let fallbackTimer = null;
  let reloadTimer = null;
  let controllerCleanup = null;
  let hadController = Boolean(navigatorObj?.serviceWorker?.controller);

  const setChecking = (val) => {
    checking = val;
    onCheckingChange?.(val);
  };

  const isSensitiveNow = () => {
    try {
      const path = typeof getPathname === 'function' ? getPathname() : '';
      return isSensitiveTransactionRoute(path || '');
    } catch {
      return false;
    }
  };

  const canAutoReloadNow = () => {
    if (destroyed || reloaded) return false;
    if (navigatorObj && navigatorObj.onLine === false) return false;
    try {
      const lastStr = storage?.getItem?.(AUTO_RELOAD_GUARD_KEY);
      const lastAt = Number(lastStr || 0);
      if (Number.isFinite(lastAt) && lastAt > 0 && Date.now() - lastAt < autoReloadCooldownMs) {
        return false;
      }
    } catch {
      // Allow reload if storage is blocked in private browsing
    }
    return true;
  };

  const clearTimers = () => {
    if (promotionTimer) {
      clearTimeout(promotionTimer);
      promotionTimer = null;
    }
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    if (reloadTimer) {
      clearTimeout(reloadTimer);
      reloadTimer = null;
    }
  };

  const safeReload = ({ bypassThrottle = false } = {}) => {
    if (reloaded || destroyed) return false;
    if (navigatorObj && navigatorObj.onLine === false) return false;
    if (!bypassThrottle && !canAutoReloadNow()) {
      pendingDeferredUpdate = true;
      return false;
    }
    reloaded = true;
    pendingDeferredUpdate = false;
    controllerChangedWhileDeferred = false;
    clearTimers();
    try {
      storage?.setItem?.(AUTO_RELOAD_GUARD_KEY, String(Date.now()));
    } catch {
      // Ignore storage write errors
    }
    try {
      windowObj?.location?.reload?.();
      return true;
    } catch {
      return false;
    }
  };

  const scheduleSafeReload = ({ bypassSensitiveRoute = false, bypassThrottle = false } = {}) => {
    if (destroyed || reloaded) return false;
    if (!bypassSensitiveRoute && isSensitiveNow()) {
      pendingDeferredUpdate = true;
      onUpdateStateChange?.({ status: 'deferred', pendingReload: true });
      if (!needRefreshNotified) {
        needRefreshNotified = true;
        onNeedRefresh?.();
      }
      return false;
    }
    if (!bypassThrottle && !canAutoReloadNow()) {
      pendingDeferredUpdate = true;
      onUpdateStateChange?.({ status: 'deferred', pendingReload: true });
      return false;
    }
    pendingDeferredUpdate = false;
    controllerChangedWhileDeferred = false;
    onUpdateStateChange?.({ status: 'updating', pendingReload: true });
    if (autoReloadDelayMs > 0) {
      if (!reloadTimer) {
        reloadTimer = setTimeout(() => {
          reloadTimer = null;
          safeReload({ bypassThrottle });
        }, autoReloadDelayMs);
      }
    } else {
      safeReload({ bypassThrottle });
    }
    return true;
  };

  const applyUpdate = async ({ bypassSensitiveRoute = false, bypassThrottle = false } = {}) => {
    if (applying || destroyed) return false;
    if (!bypassSensitiveRoute && isSensitiveNow()) {
      pendingDeferredUpdate = true;
      onUpdateStateChange?.({ status: 'deferred', pendingReload: true });
      if (!needRefreshNotified) {
        needRefreshNotified = true;
        onNeedRefresh?.();
      }
      return false;
    }
    if (!bypassThrottle && !canAutoReloadNow()) {
      pendingDeferredUpdate = true;
      onUpdateStateChange?.({ status: 'deferred', pendingReload: true });
      return false;
    }
    applying = true;
    pendingDeferredUpdate = false;
    manualBypassRequested = bypassSensitiveRoute;

    try {
      storage?.setItem?.(AUTO_RELOAD_GUARD_KEY, String(Date.now()));
    } catch {
      // Ignore storage errors
    }

    try {
      if (controllerChangedWhileDeferred) {
        scheduleSafeReload({ bypassSensitiveRoute: true, bypassThrottle: true });
        return true;
      }
      if (typeof updateSWFn === 'function') {
        await updateSWFn(true);
      } else if (registration?.waiting) {
        registration.waiting.postMessage({ type: 'SKIP_WAITING' });
      } else {
        scheduleSafeReload({ bypassSensitiveRoute: true, bypassThrottle: true });
        return true;
      }

      // Graceful fallback if controllerchange event isn't fired by browser within 2.5s
      if (!fallbackTimer) {
        fallbackTimer = setTimeout(() => {
          fallbackTimer = null;
          scheduleSafeReload({ bypassSensitiveRoute: manualBypassRequested, bypassThrottle: true });
        }, 2500);
      }
      return true;
    } catch (err) {
      applying = false;
      manualBypassRequested = false;
      onError?.(err);
      return false;
    }
  };

  const triggerAutoActivation = () => {
    if (destroyed || applying) return false;
    if (isSensitiveNow()) {
      pendingDeferredUpdate = true;
      onUpdateStateChange?.({ status: 'deferred', pendingReload: true });
      if (!needRefreshNotified) {
        needRefreshNotified = true;
        onNeedRefresh?.();
      }
      return false;
    }
    if (!canAutoReloadNow()) {
      pendingDeferredUpdate = true;
      onUpdateStateChange?.({ status: 'deferred', pendingReload: true });
      return false;
    }
    onUpdateStateChange?.({ status: 'updating', pendingReload: true });
    if (autoReloadDelayMs > 0) {
      if (!promotionTimer) {
        promotionTimer = setTimeout(() => {
          promotionTimer = null;
          void applyUpdate();
        }, autoReloadDelayMs);
      }
    } else {
      void applyUpdate();
    }
    return true;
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
      if (registration?.waiting) {
        triggerAutoActivation();
      }
      return true;
    } catch (err) {
      onError?.(err);
      return false;
    } finally {
      setChecking(false);
    }
  };

  const notifyRouteChange = (nextPathname = '') => {
    if (destroyed || reloaded || !pendingDeferredUpdate) return false;
    if (isSensitiveTransactionRoute(nextPathname || '')) {
      return false;
    }
    if (!canAutoReloadNow()) {
      return false;
    }
    if (!controllerChangedWhileDeferred && (registration?.waiting || needRefreshNotified) && !applying) {
      onUpdateStateChange?.({ status: 'updating', pendingReload: true });
      void applyUpdate({ bypassSensitiveRoute: true });
      return true;
    }
    return scheduleSafeReload({ bypassSensitiveRoute: true });
  };

  const handleVisibilityOrResume = (evt) => {
    if (documentObj && documentObj.visibilityState === 'hidden') return;
    checkForUpdates({ force: Boolean(evt?.persisted) });
  };

  const handleOnline = () => {
    checkForUpdates({ force: true });
  };

  const start = async () => {
    if (started || destroyed || typeof registerSWImpl !== 'function') return null;
    started = true;

    const swContainer = navigatorObj?.serviceWorker;
    if (swContainer?.controller) {
      hadController = true;
    }

    if (swContainer && typeof swContainer.addEventListener === 'function') {
      const handleControllerChange = () => {
        if (destroyed) return;
        const shouldReload = hadController || applying;
        hadController = true;
        if (!shouldReload) {
          // First-ever SW installation taking control must not trigger an unexpected reload
          return;
        }
        if (fallbackTimer) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        if (!manualBypassRequested && isSensitiveNow()) {
          controllerChangedWhileDeferred = true;
          pendingDeferredUpdate = true;
          onUpdateStateChange?.({ status: 'deferred', pendingReload: true });
          if (!needRefreshNotified) {
            needRefreshNotified = true;
            onNeedRefresh?.();
          }
          return;
        }
        safeReload({ bypassThrottle: applying || manualBypassRequested });
      };
      swContainer.addEventListener('controllerchange', handleControllerChange);
      controllerCleanup = () =>
        swContainer.removeEventListener('controllerchange', handleControllerChange);
    }

    try {
      updateSWFn = registerSWImpl({
        immediate: true,
        onNeedRefresh() {
          if (destroyed) return;
          if (!needRefreshNotified) {
            needRefreshNotified = true;
            onNeedRefresh?.();
          }
          triggerAutoActivation();
        },
        onOfflineReady() {
          if (destroyed) return;
          onOfflineReady?.();
        },
        onRegisteredSW(_swUrl, reg) {
          registration = reg || null;
          if (registration && !destroyed) {
            if (registration.waiting) {
              triggerAutoActivation();
            }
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
    clearTimers();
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
    notifyRouteChange,
    getState: () => ({
      started,
      needRefreshNotified,
      applying,
      pendingDeferredUpdate,
      reloaded,
      hadController,
      hasRegistration: Boolean(registration),
    }),
  };
}
