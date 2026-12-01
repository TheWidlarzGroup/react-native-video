import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DependencyList,
} from 'react';

type Entry<T, D> = {
  object: T;
  dependencies: D[];
  released: boolean;
};

/**
 * @internal
 * A hook that helps to manage the lifecycle of a native instance in a React component.
 * It allows instance to be recreated when dependencies change, but not when the component is hot reloaded.
 *
 * When dependencies change, the new instance is created during render and the old one is
 * released when that render is committed, so for that moment both exist.
 *
 * @param config.factory - The factory function that creates the instance.
 * @param config.cleanup - The cleanup function that destroys the instance.
 * @param config.dependenciesEqualFn - The function that compares the dependencies.
 *
 * @param dependencies - The dependencies array.
 * @returns The managed instance.
 */
export const useManagedInstance = <T, D extends DependencyList[number]>(
  config: {
    factory: () => T;
    cleanup: (object: T) => void;
    dependenciesEqualFn?: (a: D, b?: D) => boolean;
  },
  dependencies: D[]
): T => {
  const { factory, cleanup, dependenciesEqualFn } = config;

  // The instance on screen, and the one a render made that has not been committed (yet).
  // A render can be thrown away or wait (a transition, Suspense) while the screen still shows
  // the previous one, so a render only creates. Releasing waits for the commit.
  const committed = useRef<Entry<T, D> | null>(null);
  const pending = useRef<Entry<T, D> | null>(null);
  const isFastRefresh = useRef(false);

  // Changed to make a render replace an instance that was released while it stays mounted
  const [generation, setGeneration] = useState(0);

  const release = (entry: Entry<T, D> | null) => {
    if (!entry || entry.released) return;
    entry.released = true;
    cleanup(entry.object);
  };

  const entry = useMemo(() => {
    const isFor = (candidate: Entry<T, D> | null): candidate is Entry<T, D> =>
      candidate != null &&
      !candidate.released &&
      candidate.dependencies.length === dependencies.length &&
      dependencies.every(
        (value, index) =>
          dependenciesEqualFn?.(value, candidate.dependencies[index]) ??
          value === candidate.dependencies[index]
      );

    if (isFor(committed.current)) {
      // If useMemo is re-evaluated, but dependencies are the same
      // and object is still the same, we can assume that that
      // the component is being hot reloaded
      isFastRefresh.current = true;
      return committed.current;
    }

    // The same render again: a retry, or Strict Mode
    if (isFor(pending.current)) {
      return pending.current;
    }

    release(pending.current);
    pending.current = { object: factory(), dependencies, released: false };
    return pending.current;

    // factory and cleanup are stable, so we don't need to re-evaluate
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...dependencies, generation]);

  // A render of the instance on screen: the uncommitted one was given up, or its render starts
  // over and makes a new one. Here and not in an effect, because going back to the committed
  // dependencies renders without a commit.
  if (pending.current !== entry) {
    release(pending.current);
    pending.current = null;
  }

  useLayoutEffect(() => {
    if (entry.released) {
      // Released by an unmount that was undone (Strict Mode, a hidden Activity)
      setGeneration((value) => value + 1);
      return;
    }

    const previous = committed.current;
    committed.current = entry;
    if (pending.current === entry) pending.current = null;
    if (previous !== entry) release(previous);

    // only a new instance has something to commit; Strict Mode runs this again on its own
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry]);

  useEffect(() => {
    return () => {
      if (isFastRefresh.current) return;
      release(committed.current);
      release(pending.current);
      committed.current = null;
      pending.current = null;
    };

    // factory and cleanup are stable, so we don't need to re-evaluate
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The flag lives from a render to the effects of its commit; a hot reload cleans up
  // before this runs.
  useEffect(() => {
    isFastRefresh.current = false;
  });

  return entry.object;
};
