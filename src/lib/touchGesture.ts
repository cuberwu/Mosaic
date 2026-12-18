export const PROVISIONAL_PINCH_WINDOW_MS = 450;
export const PROVISIONAL_PINCH_MAX_TRAVEL_PX = 14;
const REST_SLOP_PX = 4;
const PINCH_SLOP_PX = 6;
// Moves from the same two-finger motion can arrive in separate pointer events.
const MOVE_SKEW_MS = 50;

export interface ActiveTouchGestureCheck {
  activeGesture: "none" | "pan" | "paint" | "shape";
  activePointerIsTouch: boolean;
  elapsedMs: number;
  maxExcursionPx: number;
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
  // Holding a finger still is not a stroke. Let it anchor a pinch indefinitely.
  return state.maxExcursionPx <= REST_SLOP_PX || (
    state.elapsedMs <= PROVISIONAL_PINCH_WINDOW_MS &&
    state.maxExcursionPx <= PROVISIONAL_PINCH_MAX_TRAVEL_PX
  );
}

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
  eitherFinger: boolean;
  deadline: number;
  confirmed: boolean;
};

// Only admitted contacts are tracked. An ignored palm cannot become the
// primary contact when the drawing finger lifts and starts another stroke.
export class CanvasGesture {
  private first: Contact | null = null;
  private firstIsTouch = false;
  private startedAt = 0;
  private origin: Point = { x: 0, y: 0 };
  private maxExcursion = 0;
  private paired = false;
  private pair: Pair | null = null;

  get restingTouch() {
    return this.firstIsTouch && this.maxExcursion <= REST_SLOP_PX;
  }

  get singleTouchTap() {
    return this.firstIsTouch && !this.paired;
  }

  down(e: PointerSample, activeGesture: ActiveTouchGestureCheck["activeGesture"]) {
    const point = { id: e.pointerId, x: e.clientX, y: e.clientY };
    if (!this.first) {
      this.first = point;
      this.firstIsTouch = e.pointerType === "touch";
      this.startedAt = e.timeStamp;
      this.origin = { ...point };
      this.maxExcursion = 0;
      this.paired = false;
      return "primary";
    }

    if (this.pair || !this.firstIsTouch || e.pointerType !== "touch") return "ignore";
    if (!canPairForPinch({
      activeGesture,
      activePointerIsTouch: this.firstIsTouch,
      elapsedMs: e.timeStamp - this.startedAt,
      maxExcursionPx: this.maxExcursion,
    })) return "ignore";

    const confirmed = activeGesture === "none" || activeGesture === "pan";
    this.paired = true;
    this.pair = {
      second: point,
      origin: { ...point },
      start: measure(this.first, point),
      eitherFinger: this.restingTouch,
      deadline: e.timeStamp + PROVISIONAL_PINCH_WINDOW_MS,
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
      // Use peak displacement, not accumulated sensor jitter. Returning to the
      // starting point after drawing a loop must not make the stroke provisional.
      this.maxExcursion = Math.max(this.maxExcursion,
        Math.hypot(e.clientX - this.origin.x, e.clientY - this.origin.y));
    }
    point.x = e.clientX;
    point.y = e.clientY;
    if (!pair) return "primary";
    if (pair.confirmed) return "pinch";

    // If drawing already began, require evidence from the joining contact.
    // Otherwise either finger can stay fixed, even after a long pause.
    if (!pair.eitherFinger) {
      if (e.timeStamp > pair.deadline) {
        this.pair = null;
        return primary ? "primary" : "ignore";
      }
      if (this.maxExcursion > PROVISIONAL_PINCH_MAX_TRAVEL_PX) {
        pair.deadline = Math.min(pair.deadline, e.timeStamp + MOVE_SKEW_MS);
      }
    }

    const { second, origin, start } = pair;
    if (pair.eitherFinger || Math.hypot(second.x - origin.x, second.y - origin.y) >= PINCH_SLOP_PX) {
      const current = measure(first, second);
      if (Math.abs(current.distance - start.distance) >= PINCH_SLOP_PX ||
          Math.hypot(current.x - start.x, current.y - start.y) >= PINCH_SLOP_PX) {
        pair.confirmed = true;
        return "pinch";
      }
    }
    return primary && !pair.eitherFinger ? "primary" : "ignore";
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
