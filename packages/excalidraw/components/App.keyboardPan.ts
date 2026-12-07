import { AnimationController } from "../renderer/animation";

import type App from "./App";

/** Maximum keyboard pan speed in screen pixels per second. */
export const KEYBOARD_PAN_MAX_SPEED = 800;

/** Exponential ramp-up time constant in milliseconds while arrow keys are held. */
export const KEYBOARD_PAN_RAMP_MS = 100;

/** Exponential decay time constant in milliseconds after arrow keys are released. */
export const KEYBOARD_PAN_DECAY_MS = 150;

/** Screen-pixel speed threshold below which coasting stops and velocity zeroes. */
export const KEYBOARD_PAN_STOP_SPEED = 6;

/**
 * Minimum time in milliseconds of applied panning every arrow press gets.
 * A key released sooner stays held until this much panning has been applied,
 * so a quick tap still nudges the canvas instead of being dropped before the
 * animation loop's first moving frame.
 */
export const KEYBOARD_PAN_MIN_PRESS_MS = 50;

/**
 * Largest frame time in milliseconds applied in one step. Frames can stall
 * (background tab, hidden pane, busy main thread); without a cap the first
 * frame afterwards would apply the whole gap at once and jump the viewport.
 */
export const KEYBOARD_PAN_MAX_FRAME_MS = 50;

export type KeyboardPanDirection = "left" | "right" | "up" | "down";

export type KeyboardPanVelocity = {
  x: number;
  y: number;
};

const KEY_TO_DIRECTION: Record<string, KeyboardPanDirection | undefined> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

/**
 * Advances the keyboard-pan velocity by `deltaTimeMs` using exponential
 * smoothing toward the normalized held-key direction (or toward zero when no
 * net direction is held).
 *
 * Connected to `AppKeyboardPan`'s per-frame animation loop and kept pure so the
 * physics can be unit-tested independently of `App` and `AnimationController`.
 * Opposite keys cancel out, diagonal directions are normalized to unit length
 * so diagonal panning is not faster, and exponential interpolation keeps the
 * motion frame-rate independent.
 */
export const stepKeyboardPanVelocity = (
  velocity: KeyboardPanVelocity,
  held: ReadonlySet<KeyboardPanDirection>,
  deltaTimeMs: number,
): KeyboardPanVelocity => {
  if (deltaTimeMs <= 0) {
    return { x: velocity.x, y: velocity.y };
  }

  let dx = (held.has("right") ? 1 : 0) - (held.has("left") ? 1 : 0);
  let dy = (held.has("down") ? 1 : 0) - (held.has("up") ? 1 : 0);

  const mag = Math.hypot(dx, dy);
  let targetX = 0;
  let targetY = 0;
  let tau = KEYBOARD_PAN_DECAY_MS;

  if (mag > 0) {
    dx /= mag;
    dy /= mag;
    targetX = dx * KEYBOARD_PAN_MAX_SPEED;
    targetY = dy * KEYBOARD_PAN_MAX_SPEED;
    tau = KEYBOARD_PAN_RAMP_MS;
  }

  const factor = 1 - Math.exp(-deltaTimeMs / tau);
  return {
    x: velocity.x + (targetX - velocity.x) * factor,
    y: velocity.y + (targetY - velocity.y) * factor,
  };
};

/**
 * Manages smooth arrow-key canvas panning for an `App` instance using
 * `AnimationController` and exponential ramp-up / decay velocity physics.
 *
 * Each instance owns a unique `animationKey` symbol so multiple editors in the
 * same window animate and reset independently. Public handlers are arrow-function
 * fields so callers can pass or destructure them without losing `this`.
 */
export class AppKeyboardPan {
  readonly animationKey = Symbol("keyboardPan");

  private held = new Set<KeyboardPanDirection>();
  /** Applied panning time (ms) per held direction since it was pressed. */
  private appliedMs = new Map<KeyboardPanDirection, number>();
  /** Directions released before `KEYBOARD_PAN_MIN_PRESS_MS` was applied. */
  private pendingRelease = new Set<KeyboardPanDirection>();
  private velocity: KeyboardPanVelocity = { x: 0, y: 0 };

  constructor(private app: App) {}

  /**
   * Reports whether this instance's pan animation loop is currently registered
   * with `AnimationController`.
   */
  get isActive(): boolean {
    return AnimationController.running(this.animationKey);
  }

  /**
   * Registers an arrow key press and starts the `AnimationController` loop if
   * it is not already running. Returns `true` for arrow keys and `false` for
   * all other keys so `App` knows whether the key event was handled.
   */
  keyDown = (key: string): boolean => {
    const direction = KEY_TO_DIRECTION[key];
    if (!direction) {
      return false;
    }

    this.held.add(direction);
    this.appliedMs.set(direction, 0);
    this.pendingRelease.delete(direction);
    if (!AnimationController.running(this.animationKey)) {
      AnimationController.start(
        this.animationKey,
        this.onFrame,
        this.app.ownerWindow,
      );
    }
    return true;
  };

  /**
   * Removes an arrow key from the held set so the pan velocity either
   * redirects to remaining held keys or decays smoothly to a stop. A key
   * released before `KEYBOARD_PAN_MIN_PRESS_MS` of panning was applied stays
   * held until it has been, so short taps are not lost.
   */
  keyUp = (key: string): void => {
    const direction = KEY_TO_DIRECTION[key];
    if (!direction || !this.held.has(direction)) {
      return;
    }
    if ((this.appliedMs.get(direction) ?? 0) < KEYBOARD_PAN_MIN_PRESS_MS) {
      this.pendingRelease.add(direction);
      return;
    }
    this.release(direction);
  };

  private release(direction: KeyboardPanDirection) {
    this.held.delete(direction);
    this.appliedMs.delete(direction);
    this.pendingRelease.delete(direction);
  }

  /**
   * Clears held keys, zeroes velocity, and cancels any running animation loop.
   * Safe to call when detached or when no animation is active (e.g. on blur
   * or mode change).
   */
  reset = (): void => {
    this.held.clear();
    this.appliedMs.clear();
    this.pendingRelease.clear();
    this.velocity = { x: 0, y: 0 };
    AnimationController.cancel(this.animationKey);
  };

  /**
   * Per-frame callback driven by `AnimationController`.
   *
   * On `deltaTime === 0` (the synchronous start call and the first frame), skips
   * physics and viewport translation while returning `{}` if keys are held or
   * speed is above `KEYBOARD_PAN_STOP_SPEED` so the loop stays alive. On
   * `deltaTime > 0`, steps velocity, translates `app.viewport` in zoom-scaled
   * scene coordinates, and returns `null` once released and below stop speed.
   */
  private onFrame = ({ deltaTime: rawDeltaTime }: { deltaTime: number }) => {
    const deltaTime = Math.min(rawDeltaTime, KEYBOARD_PAN_MAX_FRAME_MS);
    if (deltaTime === 0) {
      if (
        this.held.size > 0 ||
        Math.hypot(this.velocity.x, this.velocity.y) >= KEYBOARD_PAN_STOP_SPEED
      ) {
        return {};
      }
      this.velocity = { x: 0, y: 0 };
      return null;
    }

    const nextVelocity = stepKeyboardPanVelocity(
      this.velocity,
      this.held,
      deltaTime,
    );
    this.velocity = nextVelocity;

    const { x: vx, y: vy } = nextVelocity;
    if (vx !== 0 || vy !== 0) {
      this.app.viewport.translate((prev) => ({
        scrollX: prev.scrollX - (vx * deltaTime) / 1000 / prev.zoom.value,
        scrollY: prev.scrollY - (vy * deltaTime) / 1000 / prev.zoom.value,
      }));
    }

    for (const direction of this.held) {
      this.appliedMs.set(
        direction,
        (this.appliedMs.get(direction) ?? 0) + deltaTime,
      );
    }
    for (const direction of [...this.pendingRelease]) {
      if ((this.appliedMs.get(direction) ?? 0) >= KEYBOARD_PAN_MIN_PRESS_MS) {
        this.release(direction);
      }
    }

    if (this.held.size === 0 && Math.hypot(vx, vy) < KEYBOARD_PAN_STOP_SPEED) {
      this.velocity = { x: 0, y: 0 };
      return null;
    }

    return {};
  };
}
