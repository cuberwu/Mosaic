import assert from "node:assert/strict";
import test from "node:test";
import {
  PROVISIONAL_PINCH_MAX_TRAVEL_PX,
  PROVISIONAL_PINCH_WINDOW_MS,
  canPairForPinch,
  CanvasGesture,
  pinchTransform,
} from "../src/lib/touchGesture.ts";

test("second touch is eligible for pinch confirmation while first touch is still provisional", () => {
  assert.equal(
    canPairForPinch({
      activeGesture: "paint",
      activePointerIsTouch: true,
      elapsedMs: 60,
      maxExcursionPx: 4,
    }),
    true,
  );
  assert.equal(
    canPairForPinch({
      activeGesture: "shape",
      activePointerIsTouch: true,
      elapsedMs: PROVISIONAL_PINCH_WINDOW_MS,
      maxExcursionPx: PROVISIONAL_PINCH_MAX_TRAVEL_PX,
    }),
    true,
  );
});

test("accidental second finger tap is ignored once first finger has moved while painting", () => {
  assert.equal(
    canPairForPinch({
      activeGesture: "paint",
      activePointerIsTouch: true,
      elapsedMs: 80,
      maxExcursionPx: PROVISIONAL_PINCH_MAX_TRAVEL_PX + 1,
    }),
    false,
  );
  assert.equal(
    canPairForPinch({
      activeGesture: "shape",
      activePointerIsTouch: true,
      elapsedMs: 120,
      maxExcursionPx: 30,
    }),
    false,
  );
});

test("accidental second finger tap is ignored once first finger has been painting past the grace window", () => {
  assert.equal(
    canPairForPinch({
      activeGesture: "paint",
      activePointerIsTouch: true,
      elapsedMs: PROVISIONAL_PINCH_WINDOW_MS + 1,
      maxExcursionPx: 8,
    }),
    false,
  );
});

test("palm touch never interrupts an active non-touch (pen/mouse) stroke", () => {
  assert.equal(
    canPairForPinch({
      activeGesture: "paint",
      activePointerIsTouch: false,
      elapsedMs: 10,
      maxExcursionPx: 0,
    }),
    false,
  );
});

test("background touch and single-finger pan always allow transitioning into pinch", () => {
  assert.equal(
    canPairForPinch({
      activeGesture: "none",
      activePointerIsTouch: false,
      elapsedMs: 2000,
      maxExcursionPx: 500,
    }),
    true,
  );
  assert.equal(
    canPairForPinch({
      activeGesture: "pan",
      activePointerIsTouch: true,
      elapsedMs: 2000,
      maxExcursionPx: 500,
    }),
    true,
  );
});

function point(pointerId, clientX, timeStamp, clientY = 100, pointerType = "touch") {
  return { pointerId, clientX, clientY, timeStamp, pointerType };
}

for (const tool of ["paint", "shape"]) {
  test(tool + " keeps a short stroke through a second tap, jitter and duplicate release", () => {
    const g = new CanvasGesture();
    assert.equal(g.down(point(1, 50, 0), "none"), "primary");
    assert.equal(g.move(point(1, 55, 10)), "primary");
    assert.equal(g.down(point(2, 120, 40), tool), "pending");
    assert.equal(g.move(point(2, 122, 45)), "ignore");
    assert.equal(g.move(point(1, 60, 48)), "primary");
    assert.equal(g.end(2), "ignore");
    assert.equal(g.end(2), "ignore"); // lostpointercapture following pointercancel
    assert.equal(g.pinch, null);
    assert.equal(g.move(point(1, 66, 80)), "primary");
    assert.equal(g.end(1), "primary");
    assert.equal(g.end(1), "ignore");
  });
}

test("a resting touch cannot steal the next stroke when the owner lifts first", () => {
  for (const travel of [3, 45]) {
    const g = new CanvasGesture();
    g.down(point(1, 0, 0), "none");
    g.move(point(1, travel, 20));
    assert.equal(g.down(point(2, 100, 55), "paint"), travel === 3 ? "pending" : "ignore");
    assert.equal(g.end(1), "primary");
    assert.equal(g.down(point(3, 20, 100), "none"), "primary");
    assert.equal(g.move(point(2, 150, 110)), "ignore");
    assert.equal(g.end(2), "ignore");
    assert.equal(g.move(point(3, 30, 115)), "primary");
    assert.equal(g.end(3), "primary");
  }
});

test("continued drawing or a long rest during a stroke rules out a late pinch", () => {
  for (const [x, time] of [[30, 60], [8, 500]]) {
    const g = new CanvasGesture();
    g.down(point(1, 0, 0), "none");
    g.move(point(1, 6, 10));
    g.down(point(2, 100, 30), "paint");
    assert.equal(g.move(point(1, x, time)), "primary");
    assert.equal(g.move(point(2, 180, time + 100)), "ignore");
    assert.equal(g.pinch, null);
    assert.equal(g.end(1), "primary");
  }
});

test("a delayed second finger can join a stationary first finger despite jitter", () => {
  const g = new CanvasGesture();
  g.down(point(1, 50, 0), "none");
  for (let i = 1; i <= 80; i++) {
    g.move(point(1, i % 2 ? 48 : 52, i * 10));
    assert.equal(g.restingTouch, true);
  }
  assert.equal(g.down(point(2, 152, 1200), "paint"), "pending");
  assert.equal(g.move(point(2, 172, 2300)), "pinch");
  assert.equal(g.pinch.start.distance, 100);
  assert.equal(g.pinch.current.distance, 120);
});

test("either finger can move first, with the other acting as a fixed anchor", () => {
  for (const delay of [10, 240, 1000]) {
    for (const id of [1, 2]) {
      for (const direction of [-1, 1]) {
        const g = new CanvasGesture();
        g.down(point(1, 50, 0), "none");
        g.down(point(2, 150, delay), "paint");
        assert.equal(g.move(point(id, id === 1 ? 52 : 152, delay + 5)), "ignore");
        const x = id === 1 ? 50 - direction * 30 : 150 + direction * 30;
        assert.equal(g.move(point(id, x, delay + 20)), "pinch");
        assert.equal(g.pinch.current.distance, 100 + direction * 30);
        assert.equal(g.end(id), "pinch");
        assert.equal(g.singleTouchTap, false);
      }
    }
  }
});

test("a fast pinch survives staggered move events after a small initial drag", () => {
  const g = new CanvasGesture();
  g.down(point(1, 50, 0), "none");
  g.move(point(1, 43, 200));
  assert.equal(g.down(point(2, 143, 300), "paint"), "pending");
  assert.equal(g.move(point(1, 20, 320)), "primary");
  assert.equal(g.move(point(2, 165, 336)), "pinch");
  assert.equal(g.pinch.current.distance, 145);
});

test("a loop returning to the down point is still an established stroke", () => {
  const g = new CanvasGesture();
  g.down(point(1, 50, 0), "none");
  g.move(point(1, 80, 20));
  g.move(point(1, 50, 40));
  assert.equal(g.restingTouch, false);
  assert.equal(g.down(point(2, 150, 70), "paint"), "ignore");
  assert.equal(g.move(point(2, 200, 100)), "ignore");
  assert.equal(g.end(1), "primary");
});

test("only single taps qualify for a dab, even if the second finger lifts first", () => {
  const g = new CanvasGesture();
  g.down(point(1, 20, 0), "none");
  assert.equal(g.singleTouchTap, true);
  g.down(point(2, 150, 340), "paint");
  g.end(2);
  assert.equal(g.singleTouchTap, false);
  g.end(1);
  g.down(point(3, 20, 420), "none");
  assert.equal(g.singleTouchTap, true);
});

test("pinch keeps its original span, ignores a third finger and allows rejoining", () => {
  const g = new CanvasGesture();
  g.down(point(1, 20, 0), "none");
  assert.equal(g.down(point(2, 120, 30), "paint"), "pending");
  assert.equal(g.pinch, null);
  assert.equal(g.move(point(2, 140, 55)), "pinch");
  assert.equal(g.down(point(3, 160, 70), "none"), "ignore");
  assert.equal(g.move(point(3, 180, 75)), "ignore");
  assert.equal(g.end(3), "ignore");
  assert.equal(g.pinch.start.distance, 100);
  assert.equal(g.pinch.current.distance, 120);
  assert.equal(g.end(1), "pinch");
  assert.equal(g.pinch, null);
  assert.equal(g.down(point(4, 20, 130), "none"), "pinch");
  assert.equal(g.pinch.start.distance, 120);
  assert.equal(g.end(4), "pinch");
  assert.equal(g.end(2), "primary");
});

test("two fingers panning together confirm without changing zoom", () => {
  const g = new CanvasGesture();
  g.down(point(1, 0, 0), "none");
  g.down(point(2, 100, 10), "shape");
  assert.equal(g.move(point(1, 0, 20, 108)), "ignore");
  assert.equal(g.move(point(2, 100, 22, 108)), "pinch");
  const { start, current } = g.pinch;
  assert.deepEqual(pinchTransform(start, current, {
    zoom: 1, center: { x: 200, y: 200 }, pan: { x: 15, y: 10 },
  }), { zoom: 1, pan: { x: 15, y: 18 } });
});

test("off-center pinch anchors the image point even when zoom is clamped", () => {
  const view = { zoom: 2, center: { x: 180, y: 250 }, pan: { x: 10, y: -28 } };
  const start = { x: 130, y: 220, distance: 80 };
  const current = { x: 140, y: 200, distance: 240 };
  assert.deepEqual(pinchTransform(start, current, view), {
    zoom: 4, pan: { x: 70, y: -18 },
  });
});

test("a pen remains the owner even with two simultaneous palm contacts", () => {
  const g = new CanvasGesture();
  g.down(point(1, 0, 0, 100, "pen"), "none");
  assert.equal(g.down(point(2, 100, 10), "paint"), "ignore");
  assert.equal(g.down(point(3, 200, 15), "paint"), "ignore");
  assert.equal(g.move(point(1, 50, 40, 100, "pen")), "primary");
  assert.equal(g.end(1), "primary");
});
