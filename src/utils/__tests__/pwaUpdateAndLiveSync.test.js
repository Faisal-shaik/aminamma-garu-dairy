import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  CHUNK_RECOVERY_STORAGE_KEY,
  attemptChunkRecovery,
  clearChunkRecoveryFlag,
  createPwaUpdateManager,
  isChunkLoadError,
  isSensitiveTransactionRoute,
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

    // Multiple onNeedRefresh emissions only notify banner once
    callbacks.onNeedRefresh();
    callbacks.onNeedRefresh();
    expect(needRefreshSpy).toHaveBeenCalledTimes(1);

    // applyUpdate ("Update Now") calls updateSWFn(true) and reloads cleanly once when controllerchange fires
    const ok = await manager.applyUpdate();
    expect(ok).toBe(true);
    expect(updateSWMock).toHaveBeenCalledWith(true);
    expect(reloadSpy).not.toHaveBeenCalled();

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

    // Clearing flag on next healthy route allows future deployments to recover
    clearChunkRecoveryFlag(storage);
    expect(storage.getItem(CHUNK_RECOVERY_STORAGE_KEY)).toBeNull();
  });

  it('configures VitePWA prompt mode, Workbox cleanup/runtime image cache, Vercel SW headers, and bilingual banner', () => {
    const viteCfg = read('vite.config.js');
    const vercelCfg = read('vercel.json');
    const banner = read('src/components/common/PwaUpdateBanner.jsx');

    expect(viteCfg).toContain("registerType: 'prompt'");
    expect(viteCfg).toContain('cleanupOutdatedCaches: true');
    expect(viteCfg).toContain("globIgnores: ['images/**']");
    expect(viteCfg).toContain("handler: 'StaleWhileRevalidate'");
    expect(viteCfg).toContain("cacheName: 'dairy-local-images-v1'");
    expect(viteCfg).toContain('google');

    expect(vercelCfg).toContain('"/sw.js"');
    expect(vercelCfg).toContain('no-cache, no-store, must-revalidate');

    expect(banner).toContain("t('pwa.updateTitle')");
    expect(banner).toContain("t('pwa.updateNow')");
    expect(banner).toContain("t('pwa.later')");
    expect(banner).toContain("t('pwa.checkoutSafeNote')");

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
