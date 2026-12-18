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
      clientTravelPx: 4,
    }),
    true,
  );
  assert.equal(
    canPairForPinch({
      activeGesture: "shape",
      activePointerIsTouch: true,
      elapsedMs: PROVISIONAL_PINCH_WINDOW_MS,
      clientTravelPx: PROVISIONAL_PINCH_MAX_TRAVEL_PX,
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
      clientTravelPx: PROVISIONAL_PINCH_MAX_TRAVEL_PX + 1,
    }),
    false,
  );
  assert.equal(
    canPairForPinch({
      activeGesture: "shape",
      activePointerIsTouch: true,
      elapsedMs: 120,
      clientTravelPx: 30,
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
      clientTravelPx: 2,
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
      clientTravelPx: 0,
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
      clientTravelPx: 500,
    }),
    true,
  );
  assert.equal(
    canPairForPinch({
      activeGesture: "pan",
      activePointerIsTouch: true,
      elapsedMs: 2000,
      clientTravelPx: 500,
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
    assert.equal(g.move(point(1, 53, 10)), "primary");
    assert.equal(g.down(point(2, 120, 40), tool), "pending");
    assert.equal(g.move(point(2, 122, 45)), "ignore");
    assert.equal(g.move(point(1, 58, 48)), "primary");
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

test("continued drawing or a long rest rules out a late pinch", () => {
  for (const [x, time] of [[30, 60], [2, 500]]) {
    const g = new CanvasGesture();
    g.down(point(1, 0, 0), "none");
    g.down(point(2, 100, 30), "paint");
    assert.equal(g.move(point(1, x, time)), "primary");
    assert.equal(g.move(point(2, 180, time + 1)), "ignore");
    assert.equal(g.pinch, null);
    assert.equal(g.end(1), "primary");
  }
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
  assert.equal(g.move(point(1, 0, 20, 108)), "primary");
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
