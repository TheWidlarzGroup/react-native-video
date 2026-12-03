// Shared fakes for `react-native` and `react-native-nitro-modules`.
//
// bun's mock.module is process-wide and module instances are cached, so two test files
// registering their own fakes for the same module would fight over which one the
// library actually sees. Every test that needs native mocked imports this module
// (which registers the mocks once) and drives behaviour through the exported state.
// Import it BEFORE importing anything from ../src that touches native, and load the
// library module under test with a dynamic import so the mocks are in place first.
import { mock } from 'bun:test';
import { createElement } from 'react';

export const platform = { OS: 'ios' as string };

export const assets = {
  resolved: { uri: 'file:///asset.mp4' } as { uri?: unknown } | null,
};

export const sourceFactory = {
  calls: {
    fromUri: [] as string[],
    fromVideoConfig: [] as Record<string, unknown>[],
  },
  throws: null as unknown,
};

export type FakePlayer = {
  source: unknown;
  eventEmitter: FakeEmitter;
  released: number;
  plays: number;
  play: () => void;
  pause: () => void;
  initialize: () => Promise<void>;
  replaceSourceAsync: (source: unknown) => Promise<void>;
  generateThumbnails: (
    times: number[],
    options?: unknown,
    onThumbnailReady?: (thumbnail: unknown, index: number) => void
  ) => Promise<unknown[]>;
  release: () => void;
};

// The VideoCacheManager hybrid object: records calls, answers from this state.
export const videoCache = {
  created: 0,
  calls: [] as [string, ...unknown[]][],
  size: 0,
  removed: true,
  // What every method throws before it makes its promise.
  throws: null as unknown,
};

export const player = {
  playThrows: null as unknown,
  initializeRejects: null as unknown,
  // When set, initialize() returns this instead of resolving/rejecting immediately.
  initializeImpl: null as (() => Promise<void>) | null,
  replaceSourceRejects: null as unknown,
  thumbnailsRejects: null as unknown,
  thumbnailCalls: [] as { times: number[]; options?: unknown }[],
  released: 0,
  // Every native player the fake factory handed out, oldest first.
  created: [] as FakePlayer[],
};

// Every native view manager the fake factory handed out, oldest first. Each one records
// what the library assigned to it, so tests can read the props that reached native.
export type FakeViewManager = Record<string, unknown> & {
  nitroId: number;
  clearAllListeners: () => void;
};

export const viewManagers = {
  created: [] as FakeViewManager[],
  // When true, createViewManager returns null (native found no view for the id).
  createReturnsNull: false,
};

export function resetNativeMocks() {
  platform.OS = 'ios';
  assets.resolved = { uri: 'file:///asset.mp4' };
  sourceFactory.calls.fromUri = [];
  sourceFactory.calls.fromVideoConfig = [];
  sourceFactory.throws = null;
  player.playThrows = null;
  player.initializeRejects = null;
  player.initializeImpl = null;
  player.replaceSourceRejects = null;
  player.thumbnailsRejects = null;
  player.thumbnailCalls = [];
  player.released = 0;
  player.created = [];
  viewManagers.created = [];
  viewManagers.createReturnsNull = false;
  videoCache.calls = [];
  videoCache.size = 0;
  videoCache.removed = true;
  videoCache.throws = null;
}

export type FakeEmitter = {
  // Delivers a native event to everything subscribed through addOn<Event>Listener.
  emit: (event: string, ...args: unknown[]) => void;
  listenerCount: (event: string) => number;
  clearAllListeners: () => void;
};

// Accepts any addOn*Listener call, keeps the listeners so tests can emit to them,
// and returns a removable subscription.
export function fakeEmitter(): FakeEmitter {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const key = (event: string) =>
    `add${event[0]!.toUpperCase()}${event.slice(1)}Listener`;
  const api: FakeEmitter = {
    emit: (event, ...args) =>
      listeners.get(key(event))?.forEach((fn) => fn(...args)),
    listenerCount: (event) => listeners.get(key(event))?.size ?? 0,
    clearAllListeners: () => listeners.clear(),
  };
  return new Proxy(api, {
    get(target, prop: string) {
      if (prop in target) return target[prop as keyof FakeEmitter];
      if (/^addOn[A-Za-z]+Listener$/.test(prop)) {
        return (fn: (...args: unknown[]) => void) => {
          const set = listeners.get(prop) ?? new Set();
          listeners.set(prop, set);
          set.add(fn);
          return { remove: () => set.delete(fn) };
        };
      }
      return undefined;
    },
  });
}

mock.module('react-native', () => ({
  Platform: {
    get OS() {
      return platform.OS;
    },
    select: (spec: Record<string, unknown>) =>
      platform.OS in spec ? spec[platform.OS] : spec.default,
  },
  // Renderable host components for tests that render library views.
  Image: Object.assign(
    (props: Record<string, unknown>) => createElement('Image', props),
    { resolveAssetSource: () => assets.resolved }
  ),
  View: 'View',
  // The lookup NativeVideoView does before it renders the native component.
  UIManager: { hasViewManagerConfig: () => true },
  StyleSheet: {
    absoluteFill: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
  },
}));

// The Fabric spec file calls this at import time; render a plain host element instead.
mock.module('react-native/Libraries/Utilities/codegenNativeComponent', () => ({
  default: (name: string) => name,
}));

mock.module('react-native-nitro-modules', () => ({
  NitroModules: {
    updateMemorySize: () => {},
    createHybridObject: (name: string) => {
      if (name === 'VideoPlayerSourceFactory') {
        return {
          // Like the native factory, the returned source exposes the resolved config
          // (useVideoPlayer reads `source.config.initializeOnCreation`).
          fromUri: (uri: string) => {
            if (sourceFactory.throws) throw sourceFactory.throws;
            sourceFactory.calls.fromUri.push(uri);
            return {
              name: 'VideoPlayerSource',
              uri,
              config: { uri, initializeOnCreation: true },
            };
          },
          fromVideoConfig: (config: Record<string, unknown>) => {
            if (sourceFactory.throws) throw sourceFactory.throws;
            sourceFactory.calls.fromVideoConfig.push(config);
            return { name: 'VideoPlayerSource', uri: config.uri, config };
          },
        };
      }
      if (name === 'VideoPlayerFactory') {
        return {
          createPlayer: (source: unknown) => {
            const fake: FakePlayer = {
              source,
              eventEmitter: fakeEmitter(),
              released: 0,
              plays: 0,
              play: () => {
                if (player.playThrows) throw player.playThrows;
                fake.plays++;
              },
              pause: () => {},
              initialize: () => {
                if (player.initializeImpl) return player.initializeImpl();
                return player.initializeRejects
                  ? Promise.reject(player.initializeRejects)
                  : Promise.resolve();
              },
              replaceSourceAsync: (nextSource: unknown) => {
                if (player.replaceSourceRejects) {
                  return Promise.reject(player.replaceSourceRejects);
                }
                fake.source = nextSource;
                return Promise.resolve();
              },
              generateThumbnails: (
                times: number[],
                options?: unknown,
                onThumbnailReady?: (thumbnail: unknown, index: number) => void
              ) => {
                player.thumbnailCalls.push({ times, options });
                if (player.thumbnailsRejects) {
                  return Promise.reject(player.thumbnailsRejects);
                }
                // Like the native VideoThumbnail HybridObject: times reported back from
                // cropStart when the wrapper passes requestedTimes and timeOffset.
                const { requestedTimes, timeOffset = 0 } = (options ?? {}) as {
                  requestedTimes?: number[];
                  timeOffset?: number;
                };
                const thumbnails = times.map((time, i) => ({
                  width: 160,
                  height: 90,
                  requestedTime: requestedTimes?.[i] ?? time,
                  actualTime: Math.max(0, time - timeOffset),
                  toDataUri: () => `data:image/jpeg;base64,${i}`,
                }));
                // Native reports in completion order: last first here, to prove `index` is used.
                for (let i = thumbnails.length - 1; i >= 0; i--) {
                  onThumbnailReady?.(thumbnails[i], i);
                }
                return Promise.resolve(thumbnails);
              },
              release: () => {
                fake.released++;
                player.released++;
              },
            };
            player.created.push(fake);
            return fake;
          },
        };
      }
      if (name === 'VideoCacheManager') {
        videoCache.created++;
        const call = (...args: [string, ...unknown[]]) => {
          if (videoCache.throws) throw videoCache.throws;
          videoCache.calls.push(args);
        };
        return {
          setMaxSize: (bytes: number) => {
            call('setMaxSize', bytes);
            return Promise.resolve();
          },
          getSize: () => {
            call('getSize');
            return Promise.resolve(videoCache.size);
          },
          clear: () => {
            call('clear');
            return Promise.resolve();
          },
          remove: (uri: string, headers?: Record<string, string>) => {
            call('remove', uri, headers);
            return Promise.resolve(videoCache.removed);
          },
        };
      }
      if (name === 'VideoViewViewManagerFactory') {
        return {
          createViewManager: (nitroId: number) => {
            if (viewManagers.createReturnsNull) return null;
            // View event listeners added through add<Event>Listener, by method name, so tests
            // can see what the view subscribed and whether it removed it.
            const listeners = new Map<
              string,
              Set<(...args: unknown[]) => void>
            >();
            const target: FakeViewManager = {
              nitroId,
              clearAllListeners: () => listeners.clear(),
              listeners,
            };
            const manager = new Proxy(target, {
              get(object, prop: string) {
                if (prop in object) return object[prop];
                if (/^add(On|Will)[A-Za-z]+Listener$/.test(prop)) {
                  return (fn: (...args: unknown[]) => void) => {
                    const set = listeners.get(prop) ?? new Set();
                    listeners.set(prop, set);
                    set.add(fn);
                    return { remove: () => set.delete(fn) };
                  };
                }
                return undefined;
              },
            });
            viewManagers.created.push(manager);
            return manager;
          },
        };
      }
      throw new Error(`unexpected hybrid object ${name}`);
    },
  },
}));
