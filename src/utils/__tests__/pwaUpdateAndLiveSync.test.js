import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AUTO_RELOAD_GUARD_KEY,
  CHUNK_RECOVERY_STORAGE_KEY,
  attemptChunkRecovery,
  clearChunkRecoveryFlag,
  createPwaUpdateManager,
  isChunkLoadError,
  isSensitiveTransactionRoute,
  registerCustomServiceWorker,
} from '../pwaUpdate';
import {
  PUBLIC_REALTIME_TABLES,
  detectCartLiveChanges,
  subscribePublicStorefrontRealtime,
} from '../liveSyncHelpers';
import { DairyPicture, resolveWebpSource } from '../../components/common/DairyPicture';
import { resolveRouteDocumentTitle } from '../../components/common/RouteTitleManager';
import { en } from '../../translations/en';
import { te } from '../../translations/te';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function createMockEventTarget(extra = {}) {
  const listeners = new Map();
  return {
    ...extra,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    emit(type, payload) {
      for (const fn of listeners.get(type) || []) {
        fn(payload);
      }
    },
    listenerCount(type) {
      return listeners.get(type)?.size || 0;
    },
  };
}

describe('Controlled PWA Update System & Stale Chunk Recovery', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('registers SW, suppresses duplicate refresh prompts, and triggers updates on resume/focus/pageshow/online/interval', async () => {
    const updateMock = vi.fn().mockResolvedValue(undefined);
    const updateSWMock = vi.fn().mockResolvedValue(undefined);
    const needRefreshSpy = vi.fn();
    const offlineReadySpy = vi.fn();
    const swContainer = createMockEventTarget();
    const reloadSpy = vi.fn();
    const windowObj = createMockEventTarget({ location: { reload: reloadSpy } });
    const documentObj = createMockEventTarget({ visibilityState: 'visible' });
    const navigatorObj = { onLine: true, serviceWorker: swContainer };

    let callbacks;
    const manager = createPwaUpdateManager({
      registerSWImpl: (opts) => {
        callbacks = opts;
        return updateSWMock;
      },
      windowObj,
      documentObj,
      navigatorObj,
      onNeedRefresh: needRefreshSpy,
      onOfflineReady: offlineReadySpy,
      checkCooldownMs: 15000,
      periodicIntervalMs: 60000,
    });

    await manager.start();
    callbacks.onRegisteredSW('/sw.js', { update: updateMock });
    await Promise.resolve();
    expect(updateMock).toHaveBeenCalledTimes(1);

    // Offline ready callback propagates
    callbacks.onOfflineReady();
    expect(offlineReadySpy).toHaveBeenCalledTimes(1);

    // Within cooldown -> visibility/focus/pageshow do not spam registration.update()
    documentObj.emit('visibilitychange');
    windowObj.emit('focus');
    windowObj.emit('pageshow');
    expect(updateMock).toHaveBeenCalledTimes(1);

    // Past cooldown -> visibilitychange triggers check
    vi.advanceTimersByTime(16000);
    documentObj.emit('visibilitychange');
    await Promise.resolve();
    expect(updateMock).toHaveBeenCalledTimes(2);

    // Reconnecting online forces update check immediately ignoring cooldown
    windowObj.emit('online');
    await Promise.resolve();
    expect(updateMock).toHaveBeenCalledTimes(3);

    // Periodic timer triggers when visible
    vi.advanceTimersByTime(60000);
    await Promise.resolve();
    expect(updateMock).toHaveBeenCalledTimes(4);

    // Hidden document skips interval check
    documentObj.visibilityState = 'hidden';
    vi.advanceTimersByTime(60000);
    expect(updateMock).toHaveBeenCalledTimes(4);
    documentObj.visibilityState = 'visible';

    // Offline skips check
    navigatorObj.onLine = false;
    await expect(manager.checkForUpdates({ force: true })).resolves.toBe(false);
    navigatorObj.onLine = true;

    // Multiple onNeedRefresh emissions only notify banner once and automatically activate on safe routes without user click
    callbacks.onNeedRefresh();
    callbacks.onNeedRefresh();
    expect(needRefreshSpy).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(updateSWMock).toHaveBeenCalledTimes(1);
    expect(updateSWMock).toHaveBeenCalledWith(true);
    expect(manager.getState().applying).toBe(true);
    expect(reloadSpy).not.toHaveBeenCalled();

    // Duplicate applyUpdate while activation is already in progress is safely ignored
    await expect(manager.applyUpdate()).resolves.toBe(false);

    swContainer.emit('controllerchange');
    swContainer.emit('controllerchange');
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    // Fallback timeout does not trigger a second reload
    vi.advanceTimersByTime(5000);
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    // Clean teardown removes listeners and timers
    manager.destroy();
    expect(documentObj.listenerCount('visibilitychange')).toBe(0);
    expect(windowObj.listenerCount('focus')).toBe(0);
    expect(windowObj.listenerCount('pageshow')).toBe(0);
    expect(windowObj.listenerCount('online')).toBe(0);
  });

  it('activates fallback reload once if browser delays controllerchange during SW update', async () => {
    const updateSWMock = vi.fn().mockResolvedValue(undefined);
    const reloadSpy = vi.fn();
    const swContainer = createMockEventTarget();
    const windowObj = createMockEventTarget({ location: { reload: reloadSpy } });
    const documentObj = createMockEventTarget({ visibilityState: 'visible' });

    const manager = createPwaUpdateManager({
      registerSWImpl: () => updateSWMock,
      windowObj,
      documentObj,
      navigatorObj: { onLine: true, serviceWorker: swContainer },
      periodicIntervalMs: 0,
    });

    await manager.start();
    await manager.applyUpdate();
    expect(reloadSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(2600);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    manager.destroy();
  });

  it('identifies sensitive checkout/password routes and recovers cleanly from lazy chunk errors without loops', () => {
    expect(isSensitiveTransactionRoute('/checkout')).toBe(true);
    expect(isSensitiveTransactionRoute('/reset-password')).toBe(true);
    expect(isSensitiveTransactionRoute('/products')).toBe(false);

    expect(isChunkLoadError(new Error('Failed to fetch dynamically imported module /assets/Home-abc.js'))).toBe(true);
    expect(isChunkLoadError({ name: 'ChunkLoadError', message: 'Loading chunk 4 failed' })).toBe(true);
    expect(isChunkLoadError(new Error('Network validation error'))).toBe(false);

    const store = new Map();
    const storage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };
    const reloadFn = vi.fn();

    // Offline must never attempt reload
    expect(attemptChunkRecovery({ storage, navigatorObj: { onLine: false }, reloadFn })).toBe(false);
    expect(reloadFn).not.toHaveBeenCalled();

    // First online failure triggers one reload and records guard
    expect(attemptChunkRecovery({ storage, navigatorObj: { onLine: true }, reloadFn })).toBe(true);
    expect(reloadFn).toHaveBeenCalledTimes(1);
    expect(storage.getItem(CHUNK_RECOVERY_STORAGE_KEY)).toBe('1');

    // Second consecutive failure within session refuses to loop
    expect(attemptChunkRecovery({ storage, navigatorObj: { onLine: true }, reloadFn })).toBe(false);
    expect(reloadFn).toHaveBeenCalledTimes(1);

    // Clear flag on next healthy route allows future deployments to recover
    clearChunkRecoveryFlag(storage);
    expect(storage.getItem(CHUNK_RECOVERY_STORAGE_KEY)).toBeNull();
  });

  it('awaits waiting-worker promotion before lazy-chunk reload and falls back after bounded timeout', async () => {
    const store = new Map();
    const storage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };

    // Case 1: waiting SW is promoted and controllerchange fires before timeout -> reload runs after controllerchange
    const callOrder = [];
    const swContainer = createMockEventTarget({
      getRegistration: vi.fn().mockResolvedValue({
        waiting: {
          postMessage: (msg) => {
            callOrder.push(`post:${msg?.type}`);
          },
        },
      }),
    });
    const reloadFn = vi.fn(() => callOrder.push('reload'));

    const recoveryPromise = attemptChunkRecovery({
      storage,
      navigatorObj: { onLine: true, serviceWorker: swContainer },
      reloadFn,
      maxWaitMs: 500,
    });

    await vi.waitFor(() => {
      expect(callOrder).toEqual(['post:SKIP_WAITING']);
    });
    expect(reloadFn).not.toHaveBeenCalled();

    swContainer.emit('controllerchange');
    await expect(recoveryPromise).resolves.toBe(true);
    expect(callOrder).toEqual(['post:SKIP_WAITING', 'reload']);

    // Case 2: hanging getRegistration / delayed controllerchange obeys bounded timeout instead of hanging
    clearChunkRecoveryFlag(storage);
    const hangingSw = createMockEventTarget({
      getRegistration: vi.fn(() => new Promise(() => {})),
    });
    const timeoutReload = vi.fn();
    const boundedPromise = attemptChunkRecovery({
      storage,
      navigatorObj: { onLine: true, serviceWorker: hangingSw },
      reloadFn: timeoutReload,
      maxWaitMs: 400,
    });

    expect(timeoutReload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(450);
    await expect(boundedPromise).resolves.toBe(true);
    expect(timeoutReload).toHaveBeenCalledTimes(1);
  });

  it('skips reload on first-ever SW install, auto-reloads on version upgrades, promotes waiting SW, protects sensitive routes, and guards against reload loops', async () => {
    const store = new Map();
    const storage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };

    // 1) First-ever SW installation (controller starts null) must NOT reload
    const swFirst = createMockEventTarget({ controller: null });
    const reloadFirst = vi.fn();
    let cbFirst;
    const mgrFirst = createPwaUpdateManager({
      registerSWImpl: (opts) => {
        cbFirst = opts;
        return vi.fn();
      },
      windowObj: createMockEventTarget({ location: { pathname: '/', reload: reloadFirst } }),
      documentObj: createMockEventTarget({ visibilityState: 'visible' }),
      navigatorObj: { onLine: true, serviceWorker: swFirst },
      storage,
      periodicIntervalMs: 0,
    });
    await mgrFirst.start();
    cbFirst.onRegisteredSW('/sw.js', { update: vi.fn().mockResolvedValue(undefined) });
    swFirst.controller = { scriptURL: '/sw.js' };
    swFirst.emit('controllerchange');
    expect(reloadFirst).not.toHaveBeenCalled();

    // Subsequent upgrade on the same session DOES auto-reload once
    swFirst.emit('controllerchange');
    expect(reloadFirst).toHaveBeenCalledTimes(1);
    expect(storage.getItem(AUTO_RELOAD_GUARD_KEY)).toBeTruthy();
    mgrFirst.destroy();

    // 2) Reload-loop guard suppresses auto-reload AND preserves pendingDeferredUpdate until cooldown expires
    const swLoop = createMockEventTarget({ controller: { scriptURL: '/sw.js' } });
    const reloadLoop = vi.fn();
    const applyLoopMock = vi.fn().mockResolvedValue(undefined);
    const loopStatuses = [];
    let cbLoop;
    const mgrLoop = createPwaUpdateManager({
      registerSWImpl: (opts) => {
        cbLoop = opts;
        return applyLoopMock;
      },
      windowObj: createMockEventTarget({ location: { pathname: '/', reload: reloadLoop } }),
      documentObj: createMockEventTarget({ visibilityState: 'visible' }),
      navigatorObj: { onLine: true, serviceWorker: swLoop },
      storage,
      onUpdateStateChange: (s) => loopStatuses.push(s.status),
      autoReloadCooldownMs: 15000,
      periodicIntervalMs: 0,
    });
    await mgrLoop.start();
    cbLoop.onNeedRefresh();
    expect(applyLoopMock).not.toHaveBeenCalled();
    expect(reloadLoop).not.toHaveBeenCalled();
    expect(mgrLoop.getState().pendingDeferredUpdate).toBe(true);
    expect(loopStatuses[loopStatuses.length - 1]).toBe('deferred');
    // Still inside cooldown on route change -> stays deferred
    expect(mgrLoop.notifyRouteChange('/products')).toBe(false);
    expect(mgrLoop.getState().pendingDeferredUpdate).toBe(true);
    swLoop.emit('controllerchange');
    expect(reloadLoop).not.toHaveBeenCalled();
    // Advance past reload cooldown -> deferred update is now eligible and activates on route change
    vi.advanceTimersByTime(20000);
    expect(mgrLoop.notifyRouteChange('/account')).toBe(true);
    expect(applyLoopMock).toHaveBeenCalledWith(true);
    swLoop.emit('controllerchange');
    expect(reloadLoop).toHaveBeenCalledTimes(1);
    mgrLoop.destroy();

    // Advance past reload cooldown and test sensitive-route deferral + waiting worker promotion
    vi.advanceTimersByTime(20000);
    let activePath = '/checkout';
    const stateChanges = [];
    const reloadCheckout = vi.fn();
    const postMessageSpy = vi.fn();
    const swCheckout = createMockEventTarget({ controller: { scriptURL: '/sw.js' } });
    let cbCheckout;
    const mgrCheckout = createPwaUpdateManager({
      registerSWImpl: (opts) => {
        cbCheckout = opts;
        return vi.fn().mockResolvedValue(undefined);
      },
      windowObj: createMockEventTarget({ location: { reload: reloadCheckout } }),
      documentObj: createMockEventTarget({ visibilityState: 'visible' }),
      navigatorObj: { onLine: true, serviceWorker: swCheckout },
      storage,
      getPathname: () => activePath,
      onUpdateStateChange: (s) => stateChanges.push(s.status),
      periodicIntervalMs: 0,
    });
    await mgrCheckout.start();
    const regCheckout = {
      waiting: { postMessage: postMessageSpy },
      update: vi.fn().mockResolvedValue(undefined),
    };
    cbCheckout.onRegisteredSW('/sw.js', regCheckout);

    // Waiting SW on /checkout defers without posting SKIP_WAITING prematurely
    expect(postMessageSpy).not.toHaveBeenCalled();
    expect(stateChanges).toContain('deferred');
    expect(mgrCheckout.getState().pendingDeferredUpdate).toBe(true);

    // Also if controllerchange fires while on /checkout, reload stays deferred until route exit
    swCheckout.emit('controllerchange');
    expect(reloadCheckout).not.toHaveBeenCalled();

    // Still stays deferred when moving to /reset-password
    activePath = '/reset-password';
    expect(mgrCheckout.notifyRouteChange('/reset-password')).toBe(false);
    expect(reloadCheckout).not.toHaveBeenCalled();

    // Navigating away to a safe route completes deferred reload automatically
    activePath = '/products';
    expect(mgrCheckout.notifyRouteChange('/products')).toBe(true);
    expect(reloadCheckout).toHaveBeenCalledTimes(1);
    mgrCheckout.destroy();

    // 2b) Waiting SW deferred on /checkout WITHOUT prior controllerchange promotes on route exit
    vi.advanceTimersByTime(20000);
    let pathDeferredWait = '/checkout';
    const reloadDeferredWait = vi.fn();
    const applyDeferredWait = vi.fn().mockResolvedValue(undefined);
    const swDeferredWait = createMockEventTarget({ controller: { scriptURL: '/sw.js' } });
    let cbDeferredWait;
    const mgrDeferredWait = createPwaUpdateManager({
      registerSWImpl: (opts) => {
        cbDeferredWait = opts;
        return applyDeferredWait;
      },
      windowObj: createMockEventTarget({ location: { reload: reloadDeferredWait } }),
      documentObj: createMockEventTarget({ visibilityState: 'visible' }),
      navigatorObj: { onLine: true, serviceWorker: swDeferredWait },
      storage,
      getPathname: () => pathDeferredWait,
      periodicIntervalMs: 0,
    });
    await mgrDeferredWait.start();
    cbDeferredWait.onRegisteredSW('/sw.js', {
      waiting: { postMessage: vi.fn() },
      update: vi.fn().mockResolvedValue(undefined),
    });
    expect(applyDeferredWait).not.toHaveBeenCalled();
    pathDeferredWait = '/account';
    expect(mgrDeferredWait.notifyRouteChange('/account')).toBe(true);
    expect(applyDeferredWait).toHaveBeenCalledWith(true);
    swDeferredWait.emit('controllerchange');
    expect(reloadDeferredWait).toHaveBeenCalledTimes(1);
    mgrDeferredWait.destroy();

    // 3) Waiting worker on a safe route triggers automatic promotion + BFCache pageshow check
    vi.advanceTimersByTime(20000);
    const updateWaitingMock = vi.fn().mockResolvedValue(undefined);
    const swWaiting = createMockEventTarget({ controller: { scriptURL: '/sw.js' } });
    const winWaiting = createMockEventTarget({ location: { pathname: '/', reload: vi.fn() } });
    const applyWaitingFn = vi.fn().mockResolvedValue(undefined);
    let cbWaiting;
    const mgrWaiting = createPwaUpdateManager({
      registerSWImpl: (opts) => {
        cbWaiting = opts;
        return applyWaitingFn;
      },
      windowObj: winWaiting,
      documentObj: createMockEventTarget({ visibilityState: 'visible' }),
      navigatorObj: { onLine: true, serviceWorker: swWaiting },
      storage,
      periodicIntervalMs: 0,
    });
    await mgrWaiting.start();
    cbWaiting.onRegisteredSW('/sw.js', {
      waiting: { postMessage: vi.fn() },
      update: updateWaitingMock,
    });
    expect(applyWaitingFn).toHaveBeenCalledWith(true);

    // iOS BFCache pageshow (persisted: true) forces immediate check even within cooldown
    winWaiting.emit('pageshow', { persisted: true });
    await Promise.resolve();
    expect(updateWaitingMock).toHaveBeenCalledTimes(2);
    mgrWaiting.destroy();
  });

  it('prevents cross-tab reload on /checkout when a safe-route tab activates a waiting worker via custom SW registration', async () => {
    const createTabStorage = () => {
      const m = new Map();
      return {
        getItem: (k) => (m.has(k) ? m.get(k) : null),
        setItem: (k, v) => m.set(k, String(v)),
        removeItem: (k) => m.delete(k),
      };
    };

    // Shared browser SW backend across two open tabs of the same origin
    const containers = [];
    const registrations = [];
    let activeController = { scriptURL: '/sw.js', version: 1 };
    let nextWorker = null;

    const createTabSwContainer = () => {
      const container = createMockEventTarget({
        get controller() {
          return activeController;
        },
        register: vi.fn(async () => {
          const reg = createMockEventTarget({
            installing: null,
            waiting: nextWorker,
            active: activeController,
            update: vi.fn().mockResolvedValue(undefined),
          });
          registrations.push(reg);
          return reg;
        }),
      });
      containers.push(container);
      return container;
    };

    const swTabA = createTabSwContainer();
    const swTabB = createTabSwContainer();
    const reloadTabA = vi.fn();
    const reloadTabB = vi.fn();
    let pathTabA = '/products';
    let pathTabB = '/checkout';
    const tabBStatuses = [];

    const mgrTabA = createPwaUpdateManager({
      registerSWImpl: registerCustomServiceWorker({
        navigatorObj: { onLine: true, serviceWorker: swTabA },
        isDev: false,
      }),
      windowObj: createMockEventTarget({ location: { reload: reloadTabA } }),
      documentObj: createMockEventTarget({ visibilityState: 'visible' }),
      navigatorObj: { onLine: true, serviceWorker: swTabA },
      storage: createTabStorage(),
      getPathname: () => pathTabA,
      periodicIntervalMs: 0,
    });

    const mgrTabB = createPwaUpdateManager({
      registerSWImpl: registerCustomServiceWorker({
        navigatorObj: { onLine: true, serviceWorker: swTabB },
        isDev: false,
      }),
      windowObj: createMockEventTarget({ location: { reload: reloadTabB } }),
      documentObj: createMockEventTarget({ visibilityState: 'visible' }),
      navigatorObj: { onLine: true, serviceWorker: swTabB },
      storage: createTabStorage(),
      getPathname: () => pathTabB,
      onUpdateStateChange: (s) => tabBStatuses.push(s.status),
      periodicIntervalMs: 0,
    });

    await mgrTabA.start();
    await mgrTabB.start();
    await Promise.resolve();
    expect(swTabA.register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
    expect(swTabB.register).toHaveBeenCalledWith('/sw.js', { scope: '/' });

    // Deploy new SW v2 -> reaches waiting in both tabs; Tab A promotes it via SKIP_WAITING
    const promotedByPostMessage = vi.fn((msg) => {
      if (msg?.type === 'SKIP_WAITING') {
        activeController = { scriptURL: '/sw.js', version: 2 };
        registrations.forEach((r) => {
          r.waiting = null;
          r.active = activeController;
        });
        // Real browser broadcasts controllerchange to ALL open tabs of this origin
        containers.forEach((c) => c.emit('controllerchange'));
      }
    });

    const workerA = createMockEventTarget({ state: 'installing', postMessage: promotedByPostMessage });
    const workerB = createMockEventTarget({ state: 'installing', postMessage: promotedByPostMessage });
    nextWorker = workerA;

    registrations[0].installing = workerA;
    registrations[1].installing = workerB;
    registrations[0].emit('updatefound');
    registrations[1].emit('updatefound');

    // v2 finishes installing while Tab B is on /checkout and Tab A is on /products
    workerB.state = 'installed';
    registrations[1].waiting = workerB;
    workerB.emit('statechange');

    // Tab B stays quiet/deferred without calling SKIP_WAITING or reloading
    expect(promotedByPostMessage).not.toHaveBeenCalled();
    expect(reloadTabB).not.toHaveBeenCalled();
    expect(mgrTabB.getState().pendingDeferredUpdate).toBe(true);
    expect(tabBStatuses[tabBStatuses.length - 1]).toBe('deferred');

    // Now Tab A (/products) receives installed update -> automatically calls SKIP_WAITING -> controllerchange hits BOTH tabs
    workerA.state = 'installed';
    registrations[0].waiting = workerA;
    workerA.emit('statechange');
    await vi.waitFor(() => {
      expect(promotedByPostMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
      expect(reloadTabA).toHaveBeenCalledTimes(1);
    });

    // CRITICAL: Tab B on /checkout MUST NOT reload from Tab A's activation
    expect(reloadTabB).not.toHaveBeenCalled();
    expect(mgrTabB.getState().pendingDeferredUpdate).toBe(true);

    // Moving to /reset-password continues to protect Tab B from reloading
    pathTabB = '/reset-password';
    expect(mgrTabB.notifyRouteChange('/reset-password')).toBe(false);
    expect(reloadTabB).not.toHaveBeenCalled();

    // Once user leaves sensitive checkout/reset-password flow, Tab B completes its deferred reload once
    pathTabB = '/orders';
    expect(mgrTabB.notifyRouteChange('/orders')).toBe(true);
    expect(reloadTabB).toHaveBeenCalledTimes(1);

    mgrTabA.destroy();
    mgrTabB.destroy();

    // Also verify first-ever SW install notifies onOfflineReady only (no needRefresh, no reload)
    let firstCtrl = null;
    const swFirstOnly = createMockEventTarget({
      get controller() {
        return firstCtrl;
      },
      register: vi.fn(async () => firstReg),
    });
    const firstWorker = createMockEventTarget({ state: 'installing', postMessage: vi.fn() });
    const firstReg = createMockEventTarget({ installing: firstWorker, waiting: null, update: vi.fn() });
    const needRefreshFirst = vi.fn();
    const offlineReadyFirst = vi.fn();
    const regFn = registerCustomServiceWorker({
      navigatorObj: { onLine: true, serviceWorker: swFirstOnly },
      isDev: false,
    });
    regFn({ immediate: true, onNeedRefresh: needRefreshFirst, onOfflineReady: offlineReadyFirst });
    await Promise.resolve();
    firstWorker.state = 'installed';
    firstWorker.emit('statechange');
    expect(offlineReadyFirst).toHaveBeenCalledTimes(1);
    expect(needRefreshFirst).not.toHaveBeenCalled();
  });

  it('configures VitePWA injectRegister:false with custom SW manager, keeps Vercel no-cache headers, and renders bilingual banner', () => {
    const viteCfg = read('vite.config.js');
    const vercelCfg = read('vercel.json');
    const banner = read('src/components/common/PwaUpdateBanner.jsx');

    expect(viteCfg).toContain("registerType: 'prompt'");
    expect(viteCfg).toContain('injectRegister: false');
    expect(viteCfg).not.toContain("registerType: 'autoUpdate'");
    expect(viteCfg).not.toContain('skipWaiting: true');
    expect(viteCfg).not.toContain('clientsClaim: true');
    expect(viteCfg).toContain('cleanupOutdatedCaches: true');
    expect(viteCfg).toContain("globIgnores: ['images/**']");
    expect(viteCfg).toContain("handler: 'StaleWhileRevalidate'");
    expect(viteCfg).toContain("cacheName: 'dairy-local-images-v1'");
    expect(viteCfg).toContain('google');

    expect(vercelCfg).toContain('"/sw.js"');
    expect(vercelCfg).toContain('"/index.html"');
    expect(vercelCfg).toContain('"/"');
    expect(vercelCfg).toContain('no-cache, no-store, must-revalidate');

    expect(banner).not.toContain('virtual:pwa-register');
    expect(banner).toContain('registerCustomServiceWorker');
    expect(banner).toContain("t('pwa.updateTitle')");
    expect(banner).toContain("t('pwa.updateNow')");
    expect(banner).toContain("t('pwa.later')");
    expect(banner).toContain("t('pwa.updating')");
    expect(banner).toContain("t('pwa.checkoutSafeNote')");
    expect(banner).toContain('notifyRouteChange');

    expect(en.pwa.updateTitle).toBe('A new version of Aminamma Gari Dairy is available.');
    expect(te.pwa.updateTitle.length).toBeGreaterThan(10);
  });
});

describe('Live Business Data Synchronization & Cart Consistency', () => {
  it('restricts public Realtime listeners exclusively to non-PII storefront tables and handles fallback cleanly', () => {
    expect(PUBLIC_REALTIME_TABLES).toEqual([
      'dairy_settings',
      'products',
      'categories',
      'promotions',
    ]);
    for (const privateTable of ['orders', 'profiles', 'invoices', 'payments', 'subscriptions', 'deliveries']) {
      expect(PUBLIC_REALTIME_TABLES).not.toContain(privateTable);
    }

    // Missing Supabase client falls back safely without throwing
    const statusSpy = vi.fn();
    const unsubNoClient = subscribePublicStorefrontRealtime({ onStatus: statusSpy });
    expect(statusSpy).toHaveBeenCalledWith('fallback');
    expect(() => unsubNoClient()).not.toThrow();

    // Valid client registers listeners strictly for the 4 public tables and removes channel on cleanup
    const subscribedHandlers = [];
    let channelStatusCb = null;
    const channelObj = {
      on: vi.fn((_type, filter, cb) => {
        subscribedHandlers.push(filter.table);
        expect(filter.schema).toBe('public');
        expect(typeof cb).toBe('function');
        return channelObj;
      }),
      subscribe: vi.fn((cb) => {
        channelStatusCb = cb;
        return channelObj;
      }),
    };
    const supabaseMock = {
      channel: vi.fn(() => channelObj),
      removeChannel: vi.fn(),
    };

    const statuses = [];
    const cleanup = subscribePublicStorefrontRealtime({
      supabaseClient: supabaseMock,
      onStatus: (s) => statuses.push(s),
    });

    expect(supabaseMock.channel).toHaveBeenCalledWith('public-storefront-sync');
    expect(subscribedHandlers).toEqual(PUBLIC_REALTIME_TABLES);

    channelStatusCb('SUBSCRIBED');
    channelStatusCb('CHANNEL_ERROR');
    expect(statuses).toEqual(['subscribed', 'fallback']);

    cleanup();
    expect(supabaseMock.removeChannel).toHaveBeenCalledWith(channelObj);
  });

  it('detects live milk price changes, low stock, and unavailable products cleanly in Cart', () => {
    const prevCart = [
      {
        product_id: 'p1',
        name: 'Fresh Buffalo Milk',
        price_per_unit: 70,
        quantity: 2,
        available_stock: 25,
        is_available: true,
      },
      {
        product_id: 'p2',
        name: 'Farm Cow Milk',
        price_per_unit: 60,
        quantity: 3,
        available_stock: 10,
        is_available: true,
      },
      {
        product_id: 'p3',
        name: 'Country Ghee',
        price_per_unit: 650,
        quantity: 1,
        available_stock: 5,
        is_available: true,
      },
    ];

    const liveProducts = [
      {
        id: 'p1',
        name: 'Fresh Buffalo Milk',
        name_te: 'తాజా గేదె పాలు',
        price_per_unit: 75,
        available_stock: 20,
        is_available: true,
      },
      {
        id: 'p2',
        name: 'Farm Cow Milk',
        price_per_unit: 60,
        available_stock: 2,
        is_available: true,
      },
      {
        id: 'p3',
        name: 'Country Ghee',
        price_per_unit: 650,
        available_stock: 0,
        is_available: false,
      },
    ];

    const { nextItems, priceChanges, availabilityChanges } = detectCartLiveChanges(prevCart, liveProducts);

    expect(nextItems[0].price_per_unit).toBe(75);
    expect(nextItems[2].is_available).toBe(false);
    expect(priceChanges).toEqual([
      { product_id: 'p1', name: 'Fresh Buffalo Milk', oldPrice: 70, newPrice: 75 },
    ]);
    expect(availabilityChanges).toEqual([
      { product_id: 'p2', name: 'Farm Cow Milk', reason: 'low_stock' },
      { product_id: 'p3', name: 'Country Ghee', reason: 'unavailable' },
    ]);
  });

  it('wires LiveSyncProvider, DairySettingsContext silent refresh, and Checkout price notice', () => {
    const app = read('src/App.jsx');
    const liveSync = read('src/context/LiveSyncContext.jsx');
    const settingsCtx = read('src/context/DairySettingsContext.jsx');
    const cartCtx = read('src/context/CartContext.jsx');
    const checkout = read('src/pages/customer/CheckoutPage.jsx');

    expect(app).toContain('<LiveSyncProvider>');
    expect(app).toContain('<PwaUpdateBanner />');
    expect(app).toContain('<RouteTitleManager />');
    expect(app).toContain('lazyPage(');

    expect(liveSync).toContain('visibilitychange');
    expect(liveSync).toContain('focus');
    expect(liveSync).toContain('pageshow');
    expect(liveSync).toContain('online');

    expect(settingsCtx).toContain('{ silent = false }');
    expect(cartCtx).toContain('detectCartLiveChanges');
    expect(cartCtx).toContain('priceUpdateNotice');
    expect(checkout).toContain('refreshStorefrontData({ silent: true })');
    expect(checkout).toContain('priceUpdateNotice');
  });
});

describe('Asset Optimization, WebP Delivery & Dynamic SEO Route Titles', () => {
  it('resolves local dairy PNGs to .webp while preserving external Supabase URLs and dimensions', () => {
    expect(resolveWebpSource('/images/hero-dairy.png')).toBe('/images/hero-dairy.webp');
    const dir = '/' + 'images';
    expect(resolveWebpSource(`${dir}/cow-milk.png?v=2`)).toBe(`${dir}/cow-milk.webp?v=2`);
    expect(resolveWebpSource('https://example.supabase.co/storage/v1/object/public/products/milk.png')).toBeNull();

    const localHtml = renderToStaticMarkup(
      React.createElement(DairyPicture, {
        src: '/images/buffalo-milk.png',
        alt: 'Fresh Buffalo Milk',
        width: 800,
        height: 597,
        priority: true,
      })
    );
    expect(localHtml).toContain('<picture');
    expect(localHtml).toContain('srcSet="/images/buffalo-milk.webp"');
    expect(localHtml).toContain('src="/images/buffalo-milk.png"');
    expect(localHtml).toContain('loading="eager"');
    expect(localHtml).toContain('width="800"');

    const remoteHtml = renderToStaticMarkup(
      React.createElement(DairyPicture, {
        src: 'https://mdlvztkufwqguhcibixg.supabase.co/storage/v1/object/public/p/ghee.jpg',
        alt: 'Country Ghee',
        width: 800,
        height: 597,
      })
    );
    expect(remoteHtml).not.toContain('<picture');
    expect(remoteHtml).toContain('loading="lazy"');
  });

  it('resolves clean route document titles and serves optimized WebP & fallback assets on disk', () => {
    expect(resolveRouteDocumentTitle('/')).toContain('Aminamma Gari Dairy');
    expect(resolveRouteDocumentTitle('/products')).toContain('Fresh Dairy Products');
    expect(resolveRouteDocumentTitle('/checkout')).toContain('Checkout');
    expect(resolveRouteDocumentTitle('/admin/orders')).toContain('Admin Portal');

    const expectedImages = [
      'hero-dairy',
      'farm-story',
      'buffalo-milk',
      'cow-milk',
      'dairy-products',
    ];
    for (const base of expectedImages) {
      const webpStat = fs.statSync(path.join(ROOT, 'public/images', `${base}.webp`));
      const pngStat = fs.statSync(path.join(ROOT, 'public/images', `${base}.png`));
      expect(webpStat.size).toBeGreaterThan(5000);
      expect(webpStat.size).toBeLessThan(pngStat.size);
    }
  });
});
