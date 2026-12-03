import { test, expect, beforeEach } from 'bun:test';
import React, {
  Activity,
  StrictMode,
  Suspense,
  startTransition,
  use,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { useManagedInstance } from '../src/core/hooks/useManagedInstance';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

type Obj = { id: number };
let log: string[] = [];
let nextId = 0;

beforeEach(() => {
  log = [];
  nextId = 0;
});

// Renders nothing; reports the managed object it received on every render.
function Harness({
  dep,
  onObject,
  equal,
}: {
  dep: unknown;
  onObject: (o: Obj) => void;
  equal?: (a: unknown, b?: unknown) => boolean;
}) {
  const object = useManagedInstance<Obj, unknown>(
    {
      factory: () => {
        const o = { id: ++nextId };
        log.push(`create ${o.id}`);
        return o;
      },
      cleanup: (o) => log.push(`cleanup ${o.id}`),
      dependenciesEqualFn: equal,
    },
    [dep]
  );
  useEffect(() => {
    onObject(object);
  });
  return null;
}

type MountProps = Omit<Parameters<typeof Harness>[0], 'onObject'>;

function mount(props: MountProps) {
  const seen: Obj[] = [];
  const el = (p: MountProps) =>
    React.createElement(Harness, { ...p, onObject: (o: Obj) => seen.push(o) });
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(el(props));
  });
  return {
    seen,
    current: () => seen.at(-1)!,
    update: (p: MountProps) => act(() => renderer.update(el(p))),
    unmount: () => act(() => renderer.unmount()),
  };
}

// Instances that were created and not cleaned up.
const alive = () => {
  const ids = (word: string) =>
    log.filter((l) => l.startsWith(word)).map((l) => Number(l.split(' ')[1]));
  const cleaned = ids('cleanup');
  expect(new Set(cleaned).size).toBe(cleaned.length); // never twice
  return ids('create').filter((id) => !cleaned.includes(id));
};

// The managed object next to a child that suspends for every dependency but 'a' until
// `ready(dep)`, inside a Suspense boundary: a transition to it renders and waits.
function mountWaiting({ strict = false } = {}) {
  const gates = new Map<string, { promise: Promise<void>; open: () => void }>();
  const gate = (dep: string) => {
    let entry = gates.get(dep);
    if (!entry) {
      let open!: () => void;
      const promise = new Promise<void>((resolve) => {
        open = resolve;
      });
      entry = { promise, open };
      gates.set(dep, entry);
    }
    return entry;
  };

  let setDep!: (dep: string) => void;
  let setCount!: React.Dispatch<React.SetStateAction<number>>;
  let shown = 0;

  function Child({ dep }: { dep: string }) {
    if (dep !== 'a') use(gate(dep).promise);
    return null;
  }

  function Screen() {
    const [dep, setDepState] = useState('a');
    const [, setCountState] = useState(0);
    setDep = setDepState;
    setCount = setCountState;
    const object = useManagedInstance<Obj, unknown>(
      {
        factory: () => {
          const o = { id: ++nextId };
          log.push(`create ${o.id}`);
          return o;
        },
        cleanup: (o) => log.push(`cleanup ${o.id}`),
      },
      [dep]
    );
    useEffect(() => {
      shown = object.id;
    });
    return React.createElement(Child, { dep });
  }

  const screen = React.createElement(
    Suspense,
    { fallback: null },
    React.createElement(Screen)
  );
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(
      strict ? React.createElement(StrictMode, null, screen) : screen
    );
  });

  return {
    shown: () => shown,
    transition: (dep: string) =>
      act(async () => startTransition(() => setDep(dep))),
    tick: () => act(async () => setCount((n) => n + 1)),
    ready: (dep: string) =>
      act(async () => {
        gate(dep).open();
        await gate(dep).promise;
      }),
    unmount: () => act(() => renderer.unmount()),
  };
}

test('creates the instance once and keeps it across re-renders with equal deps', () => {
  const h = mount({ dep: 'a' });
  expect(log).toEqual(['create 1']);
  h.update({ dep: 'a' });
  h.update({ dep: 'a' });
  expect(log).toEqual(['create 1']);
  expect(h.current().id).toBe(1);
});

test('recreates the instance when a dependency changes, cleaning up the old one at the commit', () => {
  const h = mount({ dep: 'a' });
  h.update({ dep: 'b' });
  expect(log).toEqual(['create 1', 'create 2', 'cleanup 1']);
  expect(h.current().id).toBe(2);
});

test('uses dependenciesEqualFn instead of reference equality', () => {
  const equal = (a: unknown, b?: unknown) =>
    JSON.stringify(a) === JSON.stringify(b);
  const h = mount({ dep: { uri: 'x' }, equal });
  h.update({ dep: { uri: 'x' }, equal }); // new object, same content
  expect(log).toEqual(['create 1']);
  h.update({ dep: { uri: 'y' }, equal });
  expect(log).toEqual(['create 1', 'create 2', 'cleanup 1']);
});

test('cleans up on unmount', () => {
  const h = mount({ dep: 'a' });
  h.unmount();
  expect(log).toEqual(['create 1', 'cleanup 1']);
});

test('quick dependency changes leave one instance', () => {
  const h = mount({ dep: 'a' });
  h.update({ dep: 'b' });
  h.update({ dep: 'c' });
  h.update({ dep: 'a' });
  expect(h.current().id).toBe(4);
  expect(alive()).toEqual([4]);
  h.unmount();
  expect(alive()).toEqual([]);
});

test('a transition that waits keeps the instance on screen until it commits', async () => {
  const h = mountWaiting();
  await h.transition('b');
  expect(h.shown()).toBe(1);
  expect(alive()).toEqual([1, 2]);
  await h.ready('b');
  expect(h.shown()).toBe(2);
  expect(log).toEqual(['create 1', 'create 2', 'cleanup 1']);
  h.unmount();
  expect(alive()).toEqual([]);
});

test('a transition that is given up leaves its instance until the next change or unmount', async () => {
  const h = mountWaiting();
  await h.transition('b');
  await h.transition('a');
  expect(h.shown()).toBe(1);
  // React does not say that a render was given up; the waiting one may still come back.
  expect(alive()).toEqual([1, 2]);
  await h.transition('c');
  await h.ready('c');
  expect(alive()).toEqual([3]);
  h.unmount();
  expect(alive()).toEqual([]);
});

test('a transition replaced by another one releases the first instance', async () => {
  const h = mountWaiting();
  await h.transition('b');
  await h.transition('c');
  expect(alive()).toEqual([1, 3]);
  await h.ready('c');
  expect(h.shown()).toBe(3);
  expect(alive()).toEqual([3]);
  h.unmount();
  expect(alive()).toEqual([]);
});

test('updates while a transition waits use the waiting instance again', async () => {
  const h = mountWaiting();
  await h.transition('b');
  for (let i = 0; i < 10; i++) await h.tick();
  expect(h.shown()).toBe(1);
  expect(alive()).toEqual([1, 2]);
  await h.ready('b');
  expect(h.shown()).toBe(2);
  expect(log).toEqual(['create 1', 'create 2', 'cleanup 1']);
  h.unmount();
  expect(alive()).toEqual([]);
});

test('unmounting while a transition waits releases both instances', async () => {
  const h = mountWaiting();
  await h.transition('b');
  h.unmount();
  expect(alive()).toEqual([]);
});

for (const change of [false, true]) {
  test(`Strict Mode keeps one instance and releases it on unmount${change ? ' after a change' : ''}`, async () => {
    const h = mountWaiting({ strict: true });
    if (change) {
      await h.transition('b');
      await h.ready('b');
    }
    expect(alive()).toEqual([h.shown()]);
    h.unmount();
    expect(alive()).toEqual([]);
  });
}

for (const strict of [false, true]) {
  test(`a hidden Activity that is shown again has a live instance${strict ? ' (Strict Mode)' : ''}`, async () => {
    let setMode!: (mode: 'visible' | 'hidden') => void;
    let releasedSeen = 0;
    let shown = 0;
    function Child({ id }: { id: number }) {
      const check = () => {
        if (!alive().includes(id)) releasedSeen += 1;
        shown = id;
      };
      useLayoutEffect(check);
      useEffect(check);
      return null;
    }
    function Screen() {
      const object = useManagedInstance<Obj, unknown>(
        {
          factory: () => {
            const o = { id: ++nextId };
            log.push(`create ${o.id}`);
            return o;
          },
          cleanup: (o) => log.push(`cleanup ${o.id}`),
        },
        ['a']
      );
      return React.createElement(Child, { id: object.id });
    }
    function App() {
      const [mode, set] = useState<'visible' | 'hidden'>('visible');
      setMode = set;
      const children = React.createElement(Screen);
      return React.createElement(Activity, { mode, children });
    }
    const app = React.createElement(App);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        strict ? React.createElement(StrictMode, null, app) : app
      );
    });
    await act(async () => setMode('hidden'));
    await act(async () => setMode('visible'));
    // Strict Mode runs the effects of what appears twice, the first time around a cleanup.
    if (!strict) expect(releasedSeen).toBe(0);
    expect(alive()).toEqual([shown]);
    await act(async () => renderer.unmount());
    expect(alive()).toEqual([]);
  });
}

test('onCommit runs once per instance, after the old one is released', async () => {
  const committed: string[] = [];
  let set!: (dep: string) => void;
  function Screen() {
    const [dep, setDep] = useState('a');
    set = setDep;
    useManagedInstance<Obj, unknown>(
      {
        factory: () => ({ id: ++nextId }),
        cleanup: (o) => committed.push(`cleanup ${o.id}`),
        onCommit: (o) => committed.push(`commit ${o.id}`),
      },
      [dep]
    );
    return null;
  }
  await act(async () => {
    TestRenderer.create(React.createElement(Screen));
  });
  await act(async () => set('b'));
  expect(committed).toEqual(['commit 1', 'cleanup 1', 'commit 2']);
});
