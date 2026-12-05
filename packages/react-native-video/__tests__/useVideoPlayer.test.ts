import { test, expect, beforeEach } from 'bun:test';
import React, {
  Suspense,
  startTransition,
  use,
  useEffect,
  useState,
} from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { player as native, resetNativeMocks } from './helpers/nativeMocks';
import type { VideoConfig } from '../src/core/types/VideoConfig';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const { useVideoPlayer } = await import('../src/core/hooks/useVideoPlayer');
const { VideoPlayer } = await import('../src/core/VideoPlayer');

beforeEach(resetNativeMocks);

type Props = {
  source: string | VideoConfig;
  setup?: (p: InstanceType<typeof VideoPlayer>) => void;
  onPlayer: (p: InstanceType<typeof VideoPlayer>) => void;
};

function Harness({ source, setup, onPlayer }: Props) {
  const player = useVideoPlayer(source, setup);
  useEffect(() => {
    onPlayer(player);
  });
  return null;
}

function mount(props: Omit<Props, 'onPlayer'>) {
  const seen: InstanceType<typeof VideoPlayer>[] = [];
  const el = (p: Omit<Props, 'onPlayer'>) =>
    React.createElement(Harness, { ...p, onPlayer: (x) => seen.push(x) });
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(el(props));
  });
  return {
    current: () => seen.at(-1)!,
    update: (p: Omit<Props, 'onPlayer'>) => act(() => renderer.update(el(p))),
    unmount: () => act(() => renderer.unmount()),
  };
}

test('creates one native player and keeps it across re-renders with the same source', () => {
  const h = mount({ source: 'https://x/a.mp4' });
  const first = h.current();
  h.update({ source: 'https://x/a.mp4' });
  expect(native.created).toHaveLength(1);
  expect(h.current()).toBe(first);
});

test('an inline config object with the same content does not recreate the player', () => {
  const h = mount({ source: { uri: 'https://x/a.mp4' } });
  h.update({ source: { uri: 'https://x/a.mp4' } });
  h.update({ source: { uri: 'https://x/a.mp4', headers: {} } }); // different content
  expect(native.created).toHaveLength(2);
  expect(native.created[0]!.released).toBe(1);
  expect(native.created[1]!.released).toBe(0);
});

test('a config object the caller keeps around is not recreated on re-render', () => {
  // Regression for createSource writing defaults back into the caller's object,
  // which changed useVideoPlayer's JSON key between renders.
  const stable: VideoConfig = {
    uri: 'https://x/a.mpd',
    drm: { licenseUrl: 'https://l' },
  };
  const h = mount({ source: stable });
  h.update({ source: stable });
  h.update({ source: stable });
  expect(native.created).toHaveLength(1);
  expect(native.created[0]!.released).toBe(0);
});

test('changing the source releases the old player and creates a new one', () => {
  const h = mount({ source: 'https://x/a.mp4' });
  const first = h.current();
  h.update({ source: 'https://x/b.mp4' });
  expect(native.created).toHaveLength(2);
  expect(native.created[0]!.released).toBe(1);
  expect(h.current()).not.toBe(first);
});

test('setup runs synchronously during creation when initializeOnCreation is false', () => {
  const calls: string[] = [];
  mount({
    source: { uri: 'https://x/a.mp4', initializeOnCreation: false },
    setup: () => calls.push('setup'),
  });
  expect(calls).toEqual(['setup']);
  expect(native.created[0]!.eventEmitter.listenerCount('onLoadStart')).toBe(0);
});

test('with the default initializeOnCreation, setup is deferred until the native load starts and runs once', () => {
  const calls: string[] = [];
  mount({ source: 'https://x/a.mp4', setup: () => calls.push('setup') });
  expect(calls).toEqual([]);
  const emitter = native.created[0]!.eventEmitter;
  expect(emitter.listenerCount('onLoadStart')).toBe(1);
  expect(emitter.listenerCount('onStatusChange')).toBe(1);
  act(() => emitter.emit('onLoadStart', {}));
  act(() => emitter.emit('onStatusChange', 'loading'));
  expect(calls).toEqual(['setup']);
});

test('a recreated player gets its own setup call', () => {
  const calls: string[] = [];
  const h = mount({
    source: { uri: 'https://x/a.mp4', initializeOnCreation: false },
    setup: (p) => calls.push(String((p.source as { uri: string }).uri)),
  });
  h.update({
    source: { uri: 'https://x/b.mp4', initializeOnCreation: false },
    setup: (p) => calls.push(String((p.source as { uri: string }).uri)),
  });
  expect(calls).toEqual(['https://x/a.mp4', 'https://x/b.mp4']);
});

// The screen of https://x/a.mp4; a transition to https://x/b.mp4 renders and waits for open().
function mountWaiting(setup: (p: InstanceType<typeof VideoPlayer>) => void) {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  let setUri!: (uri: string) => void;
  function Wait({ uri }: { uri: string }) {
    if (uri.endsWith('b.mp4')) use(gate);
    return null;
  }
  function Screen() {
    const [uri, set] = useState('https://x/a.mp4');
    setUri = set;
    useVideoPlayer(uri, setup);
    return React.createElement(Wait, { uri });
  }
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(
      React.createElement(Suspense, null, React.createElement(Screen))
    );
  });
  return {
    transition: () =>
      act(async () => startTransition(() => setUri('https://x/b.mp4'))),
    open: () =>
      act(async () => {
        open();
        await gate;
      }),
    unmount: () => act(() => renderer.unmount()),
  };
}

const loads = (index: number) =>
  act(() => native.created[index]!.eventEmitter.emit('onLoadStart', {}));
const plays = () => native.created.map((p) => p.plays);

test('every player gets its own setup call when it loads, also before its commit', async () => {
  const calls: string[] = [];
  const h = mountWaiting((p) =>
    calls.push(String((p.source as { uri: string }).uri))
  );
  loads(0);
  await h.transition();
  loads(1);
  expect(calls).toEqual(['https://x/a.mp4', 'https://x/b.mp4']);
  expect(native.created.map((p) => p.released)).toEqual([0, 0]); // a is on screen
  await h.open();
  expect(native.created.map((p) => p.released)).toEqual([1, 0]);
});

test('play() in setup waits until the player is on screen', async () => {
  const h = mountWaiting((p) => p.play());
  loads(0);
  expect(plays()).toEqual([1]);
  await h.transition();
  loads(1);
  expect(plays()).toEqual([1, 0]);
  await h.open();
  expect(plays()).toEqual([1, 1]);
});

test('pause() after play() in setup is kept', async () => {
  const h = mountWaiting((p) => {
    p.play();
    if (native.created.length === 2) p.pause();
  });
  loads(0);
  await h.transition();
  loads(1);
  await h.open();
  expect(plays()).toEqual([1, 0]);
});

test('a player that never gets on screen does not play', async () => {
  const h = mountWaiting((p) => p.play());
  loads(0);
  await h.transition();
  loads(1);
  h.unmount();
  expect(plays()).toEqual([1, 0]);
  expect(native.created.map((p) => p.released)).toEqual([1, 1]);
});

test('play() in setup with initializeOnCreation: false plays at once on the first screen', () => {
  mount({
    source: { uri: 'https://x/a.mp4', initializeOnCreation: false },
    setup: (p) => p.play(),
  });
  expect(plays()).toEqual([1]);
});

test('unmount releases the native player', () => {
  const h = mount({ source: 'https://x/a.mp4' });
  h.unmount();
  expect(native.created[0]!.released).toBe(1);
});
