import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AnimationController } from "../renderer/animation";
import {
  AppKeyboardPan,
  KEYBOARD_PAN_DECAY_MS,
  KEYBOARD_PAN_MAX_FRAME_MS,
  KEYBOARD_PAN_MAX_SPEED,
  KEYBOARD_PAN_MIN_PRESS_MS,
  KEYBOARD_PAN_RAMP_MS,
  KEYBOARD_PAN_STOP_SPEED,
  stepKeyboardPanVelocity,
} from "../components/App.keyboardPan";

type Dir = "left" | "right" | "up" | "down";
type V = { x: number; y: number };

const held = (...d: Dir[]) => new Set<Dir>(d);

const run = (v: V, h: ReadonlySet<Dir>, totalMs: number, step = 16): V => {
  let cur = v;
  for (let t = 0; t < totalMs; t += step) {
    cur = stepKeyboardPanVelocity(cur, h, step);
  }
  return cur;
};

describe("stepKeyboardPanVelocity", () => {
  it("test_ac_0_constants_are_sane", () => {
    expect(KEYBOARD_PAN_MAX_SPEED).toBeGreaterThan(0);
    expect(KEYBOARD_PAN_RAMP_MS).toBeGreaterThan(0);
    expect(KEYBOARD_PAN_DECAY_MS).toBeGreaterThan(0);
    expect(KEYBOARD_PAN_STOP_SPEED).toBeGreaterThan(0);
    expect(KEYBOARD_PAN_STOP_SPEED).toBeLessThan(KEYBOARD_PAN_MAX_SPEED);
  });

  it("test_ac_1_approaches_max_speed_without_exceeding", () => {
    const first = stepKeyboardPanVelocity({ x: 0, y: 0 }, held("right"), 16);
    expect(first.x).toBeGreaterThan(0);
    expect(first.y).toBe(0);

    let v: V = { x: 0, y: 0 };
    for (let t = 0; t < 1000; t += 16) {
      v = stepKeyboardPanVelocity(v, held("right"), 16);
      expect(v.x).toBeLessThanOrEqual(KEYBOARD_PAN_MAX_SPEED);
      expect(v.y).toBe(0);
    }
    expect(v.x).toBeGreaterThan(KEYBOARD_PAN_MAX_SPEED * 0.99);
  });

  it("test_ac_2_ramp_up_is_gradual", () => {
    const v = stepKeyboardPanVelocity({ x: 0, y: 0 }, held("right"), 16);
    expect(v.x).toBeGreaterThan(0);
    expect(v.x).toBeLessThan(KEYBOARD_PAN_MAX_SPEED);
  });

  it("test_ac_3_diagonal_is_not_faster", () => {
    const v = run({ x: 0, y: 0 }, held("right", "down"), 1000);
    expect(v.x).toBeGreaterThan(0);
    expect(v.x).toBeCloseTo(v.y, 6);
    const mag = Math.hypot(v.x, v.y);
    expect(Math.abs(mag - KEYBOARD_PAN_MAX_SPEED)).toBeLessThanOrEqual(
      KEYBOARD_PAN_MAX_SPEED * 0.01,
    );
  });

  it("test_ac_3_direction_signs", () => {
    const v = run({ x: 0, y: 0 }, held("left", "up"), 500);
    expect(v.x).toBeLessThan(0);
    expect(v.y).toBeLessThan(0);
  });

  it("test_ac_4_opposite_keys_cancel", () => {
    expect(run({ x: 0, y: 0 }, held("left", "right"), 500)).toEqual({
      x: 0,
      y: 0,
    });
    const v = run({ x: 0, y: 0 }, held("left", "right", "down"), 1000);
    expect(Math.abs(v.x)).toBeLessThan(1e-9);
    expect(v.y).toBeGreaterThan(KEYBOARD_PAN_MAX_SPEED * 0.99);
  });

  it("test_ac_5_decays_when_released", () => {
    const one = stepKeyboardPanVelocity(
      { x: KEYBOARD_PAN_MAX_SPEED, y: 0 },
      held(),
      16,
    );
    expect(one.x).toBeGreaterThan(0);
    expect(one.x).toBeLessThan(KEYBOARD_PAN_MAX_SPEED);

    const after = run(
      { x: KEYBOARD_PAN_MAX_SPEED, y: 0 },
      held(),
      KEYBOARD_PAN_DECAY_MS * 5,
    );
    expect(Math.abs(after.x)).toBeLessThan(KEYBOARD_PAN_STOP_SPEED);
  });

  it("test_ac_5_decays_negative_velocity_toward_zero", () => {
    const v = stepKeyboardPanVelocity({ x: -500, y: 300 }, held(), 16);
    expect(v.x).toBeGreaterThan(-500);
    expect(v.x).toBeLessThan(0);
    expect(v.y).toBeLessThan(300);
    expect(v.y).toBeGreaterThan(0);
  });

  it("test_ac_6_frame_rate_independent", () => {
    const a = stepKeyboardPanVelocity({ x: 0, y: 0 }, held("right"), 100);
    let b: V = { x: 0, y: 0 };
    for (let i = 0; i < 10; i++) {
      b = stepKeyboardPanVelocity(b, held("right"), 10);
    }
    expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(Math.abs(a.x) * 0.05);

    const c = stepKeyboardPanVelocity(
      { x: KEYBOARD_PAN_MAX_SPEED, y: 0 },
      held(),
      100,
    );
    let d: V = { x: KEYBOARD_PAN_MAX_SPEED, y: 0 };
    for (let i = 0; i < 10; i++) {
      d = stepKeyboardPanVelocity(d, held(), 10);
    }
    expect(Math.abs(c.x - d.x)).toBeLessThanOrEqual(Math.abs(c.x) * 0.05);
  });

  it("test_ac_6_does_not_mutate_input", () => {
    const v = { x: 10, y: 20 };
    stepKeyboardPanVelocity(v, held("right"), 16);
    expect(v).toEqual({ x: 10, y: 20 });
  });
});

describe("AppKeyboardPan", () => {
  let now = 1000;
  let pending: (() => void) | null = null;
  let translate: ReturnType<typeof vi.fn>;
  let fakeWindow: any;
  let app: any;
  const instances: AppKeyboardPan[] = [];

  const make = () => {
    const inst = new AppKeyboardPan(app);
    instances.push(inst);
    return inst;
  };

  /** advance time by ms and fire the one scheduled frame */
  const frame = (ms: number) => {
    now += ms;
    const cb = pending;
    pending = null;
    cb?.();
  };

  beforeEach(() => {
    now = 1000;
    pending = null;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    translate = vi.fn();
    fakeWindow = {
      requestAnimationFrame: (cb: () => void) => {
        pending = cb;
        return 1;
      },
      cancelAnimationFrame: () => {
        pending = null;
      },
      setTimeout: (cb: () => void) => {
        pending = cb;
        return 1;
      },
      clearTimeout: () => {
        pending = null;
      },
    };
    app = { ownerWindow: fakeWindow, viewport: { translate } };
  });

  afterEach(() => {
    instances.forEach((i) => i.reset());
    instances.length = 0;
    AnimationController.reset();
    vi.restoreAllMocks();
  });

  /** last translate updater applied to a prevState */
  const applyLast = (zoom: number) => {
    const updater = translate.mock.calls.at(-1)![0];
    const prev = { scrollX: 100, scrollY: 100, zoom: { value: zoom } };
    const next = typeof updater === "function" ? updater(prev) : updater;
    return { dx: next.scrollX - 100, dy: next.scrollY - 100 };
  };

  it("test_ac_7_keyDown_arrow_starts_animation", () => {
    const inst = make();
    expect(inst.isActive).toBe(false);
    expect(inst.keyDown("ArrowRight")).toBe(true);
    expect(AnimationController.running(inst.animationKey)).toBe(true);
    expect(inst.isActive).toBe(true);
  });

  it("test_ac_7_keyDown_non_arrow_ignored", () => {
    const inst = make();
    expect(inst.keyDown("a")).toBe(false);
    expect(AnimationController.running(inst.animationKey)).toBe(false);
    expect(inst.isActive).toBe(false);
  });

  it("test_ac_7_all_arrows_recognized", () => {
    for (const k of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
      const inst = make();
      expect(inst.keyDown(k)).toBe(true);
      inst.reset();
    }
  });

  it("test_ac_8_reset_clears_state", () => {
    const inst = make();
    inst.keyDown("ArrowRight");
    frame(16);
    frame(16);
    inst.reset();
    expect(inst.isActive).toBe(false);
    expect(AnimationController.running(inst.animationKey)).toBe(false);
    translate.mockClear();
    frame(16);
    expect(translate).not.toHaveBeenCalled();
    // restarting uses cleared held keys: only ArrowLeft is held now
    inst.keyDown("ArrowLeft");
    frame(16);
    frame(16);
    const { dx } = applyLast(1);
    expect(dx).toBeGreaterThan(0);
  });

  it("test_ac_8_keyUp_unpressed_does_not_throw", () => {
    const inst = make();
    expect(() => inst.keyUp("ArrowLeft")).not.toThrow();
    expect(() => inst.keyUp("x")).not.toThrow();
  });

  it("test_ac_8_reset_works_detached", () => {
    const inst = make();
    inst.keyDown("ArrowRight");
    const r = inst.reset;
    expect(() => r()).not.toThrow();
    expect(inst.isActive).toBe(false);
  });

  it("test_ac_8_handlers_work_detached", () => {
    const inst = make();
    const { keyDown, keyUp } = inst;
    expect(keyDown("ArrowRight")).toBe(true);
    expect(() => keyUp("ArrowRight")).not.toThrow();
  });

  it("test_ac_9_distinct_keys_and_independent_reset", () => {
    const a = make();
    const b = make();
    expect(a.animationKey).not.toBe(b.animationKey);
    expect(typeof a.animationKey).toBe("symbol");
    a.keyDown("ArrowRight");
    b.keyDown("ArrowLeft");
    a.reset();
    expect(a.isActive).toBe(false);
    expect(b.isActive).toBe(true);
  });

  it("test_ac_10_translate_direction_and_zoom", () => {
    const inst = make();
    inst.keyDown("ArrowRight");
    frame(16); // first tick, deltaTime 0
    for (let i = 0; i < 10; i++) {
      frame(16);
    }
    expect(translate).toHaveBeenCalled();
    const z1 = applyLast(1);
    expect(z1.dx).toBeLessThan(0);
    expect(z1.dy).toBe(0);
    const z2 = applyLast(2);
    expect(z2.dx).toBeCloseTo(z1.dx / 2, 9);
    expect(z2.dy).toBe(0);
  });

  it("test_ac_10_vertical_and_left_signs", () => {
    const inst = make();
    inst.keyDown("ArrowDown");
    inst.keyDown("ArrowLeft");
    for (let i = 0; i < 6; i++) {
      frame(16);
    }
    const { dx, dy } = applyLast(1);
    expect(dx).toBeGreaterThan(0);
    expect(dy).toBeLessThan(0);
  });

  it("test_ac_11_no_translate_for_zero_delta_frames", () => {
    const inst = make();
    inst.keyDown("ArrowRight");
    expect(translate).not.toHaveBeenCalled();
    frame(16); // first tick: deltaTime 0
    expect(translate).not.toHaveBeenCalled();
    expect(inst.isActive).toBe(true);
    frame(16);
    expect(translate).toHaveBeenCalledTimes(1);
  });

  it("test_ac_11_loop_survives_while_held_and_stops_after_release", () => {
    const inst = make();
    inst.keyDown("ArrowRight");
    for (let i = 0; i < 20; i++) {
      frame(16);
    }
    expect(inst.isActive).toBe(true);
    inst.keyUp("ArrowRight");
    for (let i = 0; i < 100 && inst.isActive; i++) {
      frame(16);
    }
    expect(inst.isActive).toBe(false);
  });
  it("test_ac_12_instant_tap_still_pans", () => {
    const inst = make();
    inst.keyDown("ArrowRight");
    inst.keyUp("ArrowRight"); // released before any frame ran
    expect(inst.isActive).toBe(true);
    for (let i = 0; i < 100 && inst.isActive; i++) {
      frame(16);
    }
    expect(inst.isActive).toBe(false);
    const total = translate.mock.calls.reduce((sum, [updater]) => {
      const prev = { scrollX: 0, scrollY: 0, zoom: { value: 1 } };
      return sum + (updater(prev).scrollX - prev.scrollX);
    }, 0);
    // panning right moves scrollX negative; a tap must give a visible nudge
    expect(total).toBeLessThan(-10);
  });

  it("test_ac_12_tap_held_only_until_min_press_applied", () => {
    const inst = make();
    inst.keyDown("ArrowRight");
    inst.keyUp("ArrowRight");
    frame(16); // deltaTime 0
    const applied = () =>
      (inst as any).appliedMs.get("right") as number | undefined;
    let ms = 0;
    while ((inst as any).held.has("right")) {
      frame(16);
      ms += 16;
      expect(ms).toBeLessThanOrEqual(KEYBOARD_PAN_MIN_PRESS_MS + 16);
    }
    expect(ms).toBeGreaterThanOrEqual(KEYBOARD_PAN_MIN_PRESS_MS);
    expect(applied()).toBeUndefined();
  });

  it("test_ac_12_release_after_min_press_is_immediate", () => {
    const inst = make();
    inst.keyDown("ArrowRight");
    for (let i = 0; i < 6; i++) {
      frame(16);
    }
    inst.keyUp("ArrowRight");
    expect((inst as any).held.has("right")).toBe(false);
  });
  it("test_ac_13_stalled_frame_does_not_jump_viewport", () => {
    const inst = make();
    inst.keyDown("ArrowRight");
    inst.keyUp("ArrowRight");
    frame(16); // deltaTime 0
    frame(1000); // frame after a ~1s stall (e.g. hidden tab)
    const { dx } = applyLast(1);
    // at most one capped frame at max speed
    expect(Math.abs(dx)).toBeLessThanOrEqual(
      (KEYBOARD_PAN_MAX_SPEED * KEYBOARD_PAN_MAX_FRAME_MS) / 1000,
    );
  });
});
