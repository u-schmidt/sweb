const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/dragAutoScroll.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText, { exports: exports_ });
const { dragScrollSpeed, installDragAutoScroll } = exports_;

function eventTarget() {
  const listeners = new Map();
  return {
    listeners,
    addEventListener(type, fn, capture) { listeners.set(type, { fn, capture }); },
    removeEventListener(type, fn) { if (listeners.get(type)?.fn === fn) listeners.delete(type); },
    emit(type, event = {}) { listeners.get(type)?.fn(event); },
  };
}
function harness() {
  const win = eventTarget(), doc = { ...eventTarget(), defaultView: win };
  const element = {
    ...eventTarget(), ownerDocument: doc, scrollTop: 400, scrollHeight: 2000, clientHeight: 400,
    getBoundingClientRect: () => ({ left: 100, right: 350, top: 100, bottom: 500 }),
    contains: node => node === element,
  };
  let next = 0;
  const pending = new Map();
  const dispose = installDragAutoScroll(element, {
    request: callback => { pending.set(++next, callback); return next; },
    cancel: id => pending.delete(id),
  });
  return {
    element, doc, win, pending, dispose,
    over(x, y) {
      let prevented = false;
      doc.emit('dragover', { clientX: x, clientY: y, preventDefault() { prevented = true; } });
      return prevented;
    },
    frame(time) { const callbacks = [...pending.values()]; pending.clear(); callbacks.forEach(fn => fn(time)); },
  };
}

test('edge speed points towards the edge, ramps up, and stays zero in the middle/outside', () => {
  assert.equal(dragScrollSpeed(100, 100, 500), -720);
  assert.equal(dragScrollSpeed(500, 100, 500), 720);
  assert.ok(dragScrollSpeed(490, 100, 500) > dragScrollSpeed(460, 100, 500));
  for (const y of [99, 156, 300, 444, 501]) assert.equal(dragScrollSpeed(y, 100, 500), 0);
  assert.equal(dragScrollSpeed(100, 100, 100), 0);
  assert.equal(dragScrollSpeed(120, 100, 160), 0);
});

test('stationary dragging continues scrolling between events; moving to the middle stops it', () => {
  const h = harness();
  assert.equal(h.doc.listeners.get('dragover').capture, true);
  assert.equal(h.over(200, 495), true);
  h.over(200, 495); // Repeated dragover must not start another animation loop.
  assert.equal(h.pending.size, 1);
  h.frame(0); const first = h.element.scrollTop;
  h.frame(16); assert.ok(h.element.scrollTop > first);
  assert.equal(h.over(200, 300), false);
  assert.equal(h.pending.size, 0);
  const stopped = h.element.scrollTop;
  h.frame(32); assert.equal(h.element.scrollTop, stopped);
});

test('scrolls in both directions and stops outside the list, including horizontal exits', () => {
  const h = harness();
  h.over(200, 105); h.frame(0);
  assert.ok(h.element.scrollTop < 400);
  h.over(200, 495); h.frame(16);
  const before = h.element.scrollTop;
  h.over(351, 495); h.frame(32);
  assert.equal(h.element.scrollTop, before);
  assert.equal(h.pending.size, 0);
  h.over(200, 495); h.element.emit('dragleave', { relatedTarget: null });
  assert.equal(h.pending.size, 0);
});

test('scrolling clamps at both ends and avoids jumps after a long animation pause', () => {
  const h = harness();
  h.element.scrollTop = 1599;
  h.over(200, 500); h.frame(0); h.frame(16);
  assert.equal(h.element.scrollTop, 1600);
  assert.equal(h.pending.size, 0);
  h.element.scrollTop = 1;
  h.over(200, 100); h.frame(32); h.frame(48);
  assert.equal(h.element.scrollTop, 0);
  assert.equal(h.pending.size, 0);
  h.element.scrollTop = 400;
  h.over(200, 500); h.frame(64);
  const beforePause = h.element.scrollTop;
  h.frame(5000);
  assert.ok(h.element.scrollTop - beforePause <= 720 * 0.032 + 0.001);
});

test('drop, cancelled drag, blur and disposal cancel scrolling and release all listeners', () => {
  for (const event of ['drop', 'dragend', 'blur']) {
    const h = harness();
    h.over(200, 495); h.frame(0);
    (event === 'blur' ? h.win : h.doc).emit(event);
    assert.equal(h.pending.size, 0);
    const before = h.element.scrollTop;
    h.frame(16); assert.equal(h.element.scrollTop, before);
    h.dispose();
    assert.equal(h.doc.listeners.size, 0);
    assert.equal(h.win.listeners.size, 0);
    assert.equal(h.element.listeners.size, 0);
  }
  const h = harness();
  h.over(200, 495); h.dispose();
  assert.equal(h.pending.size, 0);
});
