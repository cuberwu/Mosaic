export const PROVISIONAL_PINCH_WINDOW_MS = 220;
export const PROVISIONAL_PINCH_MAX_TRAVEL_PX = 14;

export interface ActiveTouchGestureCheck {
  activeGesture: "none" | "pan" | "paint" | "shape";
  activePointerIsTouch: boolean;
  elapsedMs: number;
  clientTravelPx: number;
}

/**
 * Decide whether a second touch landing on the canvas can join the
 * current interaction. Pairing alone never rolls back a stroke.
 *
 * - Idle / background touches and single-finger pans always allow pinch.
 * - Brush, eraser, and shape gestures only convert to pinch while still
 *   provisional (barely moved and just started); once the user is actively
 *   painting or dragging, an accidental second touch is ignored so the
 *   in-progress stroke is never erased.
 */
export function canPairForPinch(
  state: ActiveTouchGestureCheck,
): boolean {
  if (state.activeGesture === "none" || state.activeGesture === "pan") {
    return true;
  }
  if (!state.activePointerIsTouch) {
    return false;
  }
  return (
    state.elapsedMs <= PROVISIONAL_PINCH_WINDOW_MS &&
    state.clientTravelPx <= PROVISIONAL_PINCH_MAX_TRAVEL_PX
  );
}

const PINCH_SLOP_PX = 6;

type Point = { x: number; y: number };
type Contact = Point & { id: number };
type PointerSample = Pick<PointerEvent, "pointerId" | "clientX" | "clientY" | "timeStamp" | "pointerType">;

function measure(a: Point, b: Point) {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    distance: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)),
  };
}

type Span = ReturnType<typeof measure>;
type Pair = {
  second: Contact;
  origin: Point;
  start: Span;
  joinedAt: number;
  confirmed: boolean;
};

// Only admitted contacts are tracked. An ignored palm cannot become the
// primary contact when the drawing finger lifts and starts another stroke.
export class CanvasGesture {
  private first: Contact | null = null;
  private firstIsTouch = false;
  private startedAt = 0;
  private travel = 0;
  private pair: Pair | null = null;

  down(e: PointerSample, activeGesture: ActiveTouchGestureCheck["activeGesture"]) {
    const point = { id: e.pointerId, x: e.clientX, y: e.clientY };
    if (!this.first) {
      this.first = point;
      this.firstIsTouch = e.pointerType === "touch";
      this.startedAt = e.timeStamp;
      this.travel = 0;
      return "primary";
    }

    if (this.pair || !this.firstIsTouch || e.pointerType !== "touch") return "ignore";
    if (!canPairForPinch({
      activeGesture,
      activePointerIsTouch: this.firstIsTouch,
      elapsedMs: e.timeStamp - this.startedAt,
      clientTravelPx: this.travel,
    })) return "ignore";

    const confirmed = activeGesture === "none" || activeGesture === "pan";
    this.pair = {
      second: point,
      origin: { ...point },
      start: measure(this.first, point),
      joinedAt: e.timeStamp,
      confirmed,
    };
    return confirmed ? "pinch" : "pending";
  }

  move(e: PointerSample) {
    const first = this.first;
    if (!first) return "ignore";
    const pair = this.pair;
    const primary = first.id === e.pointerId;
    const point = primary ? first : pair?.second;
    if (!point || point.id !== e.pointerId) return "ignore";
    if (primary && this.firstIsTouch && !pair?.confirmed) {
      this.travel += Math.hypot(e.clientX - point.x, e.clientY - point.y);
    }
    point.x = e.clientX;
    point.y = e.clientY;
    if (!pair) return "primary";
    if (pair.confirmed) return "pinch";

    // The drawing finger keeps painting while the other finger is stationary.
    // Once drawing wins, a late movement of the resting hand cannot undo it.
    if (this.travel > PROVISIONAL_PINCH_MAX_TRAVEL_PX ||
        e.timeStamp - pair.joinedAt > PROVISIONAL_PINCH_WINDOW_MS) {
      this.pair = null;
      return primary ? "primary" : "ignore";
    }

    const { second, origin, start } = pair;
    if (Math.hypot(second.x - origin.x, second.y - origin.y) >= PINCH_SLOP_PX) {
      const current = measure(first, second);
      if (Math.abs(current.distance - start.distance) >= PINCH_SLOP_PX ||
          Math.hypot(current.x - start.x, current.y - start.y) >= PINCH_SLOP_PX) {
        pair.confirmed = true;
        return "pinch";
      }
    }
    return primary ? "primary" : "ignore";
  }

  end(id: number) {
    const primary = this.first?.id === id;
    if (!primary && this.pair?.second.id !== id) return "ignore";
    const pair = this.pair;
    this.pair = null;
    if (pair?.confirmed) {
      // A remaining finger can rejoin a pinch, but never starts painting.
      if (primary) this.first = pair.second;
      return "pinch";
    }
    if (!primary) return "ignore";
    this.first = null;
    return "primary";
  }

  get pinch() {
    if (!this.first || !this.pair?.confirmed) return null;
    return { start: this.pair.start, current: measure(this.first, this.pair.second) };
  }
}

// Track the same image point under the moving midpoint, even at zoom limits.
export function pinchTransform(
  start: Span,
  current: Span,
  view: { zoom: number; pan: Point; center: Point },
) {
  const zoom = Math.min(4, Math.max(0.15, view.zoom * current.distance / start.distance));
  const ratio = zoom / view.zoom;
  return {
    zoom,
    pan: {
      x: view.pan.x + (current.x - start.x) + (start.x - view.center.x) * (1 - ratio),
      y: view.pan.y + (current.y - start.y) + (start.y - view.center.y) * (1 - ratio),
    },
  };
}
