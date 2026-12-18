import { test, expect } from 'bun:test';

// The web sources need the DOM lib, which the test tsconfig leaves out, so the
// path is not a literal and the module is not type-checked from here.
const mountVideoModule: string = '../src/core/web/mountVideo';
const { mountVideo } = await import(mountVideoModule);

/** The part of a DOM element that mounting uses. Insertions and removals are written down. */
class FakeElement {
  children: FakeElement[] = [];
  parentNode: FakeElement | null = null;
  constructor(
    readonly name: string,
    readonly log: string[] = []
  ) {}
  appendChild(child: FakeElement) {
    child.parentNode?.drop(child);
    this.children.push(child);
    child.parentNode = this;
    child.log.push(`into ${this.name}`);
  }
  remove() {
    this.log.push('removed');
    this.parentNode?.drop(this);
    this.parentNode = null;
  }
  private drop(child: FakeElement) {
    this.children = this.children.filter((other) => other !== child);
  }
}

test('web: a view that gets another player holds only its video', () => {
  const view = new FakeElement('view');
  const first = new FakeElement('first');
  const second = new FakeElement('second');
  mountVideo(view, first);
  mountVideo(view, second);
  expect(view.children).toEqual([second]);
  expect(first.parentNode).toBe(null);
});

test('web: a video that is in place is left alone', () => {
  const view = new FakeElement('view');
  const video = new FakeElement('video');
  mountVideo(view, video);
  mountVideo(view, video);
  expect(video.log).toEqual(['into view']);
});

test('web: two views that swap their players each hold one video', () => {
  const a = new FakeElement('a');
  const b = new FakeElement('b');
  const first = new FakeElement('first');
  const second = new FakeElement('second');
  mountVideo(a, first);
  mountVideo(b, second);
  mountVideo(a, second);
  mountVideo(b, first);
  expect(a.children).toEqual([second]);
  expect(b.children).toEqual([first]);
});
