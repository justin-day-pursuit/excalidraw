import React from "react";

import { KEYS } from "@excalidraw/common";

import { Excalidraw } from "../index";
import { AnimationController } from "../renderer/animation";

import { API } from "./helpers/api";
import { Keyboard, UI } from "./helpers/ui";
import {
  act,
  fireEvent,
  render,
  mockBoundingClientRect,
  restoreOriginalGetBoundingClientRect,
  waitFor,
} from "./test-utils";
import { GlobalTestState } from "./test-utils";

const { h } = window;

const sleep = (ms: number) =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

const pan = () => h.app.keyboardPan;

const press = (key: string, init: KeyboardEventInit = {}) => {
  const ev = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  act(() => {
    document.dispatchEvent(ev);
  });
  return ev;
};

const release = (key: string) => {
  act(() => {
    document.dispatchEvent(
      new KeyboardEvent("keyup", { key, bubbles: true, cancelable: true }),
    );
  });
};

const setup = async (viewModeEnabled: boolean) => {
  mockBoundingClientRect();
  await render(<Excalidraw handleKeyboardGlobally={true} />);
  await waitFor(() => expect(h.state.width).toBe(200));
  if (viewModeEnabled) {
    API.setAppState({ viewModeEnabled: true });
  }
};

describe("keyboard pan", () => {
  afterEach(() => {
    restoreOriginalGetBoundingClientRect();
  });

  describe("view mode on", () => {
    beforeEach(async () => {
      await setup(true);
    });

    it("test_ac_1_arrow_right_decreases_scrollX_only", async () => {
      const startX = h.state.scrollX;
      const startY = h.state.scrollY;
      press(KEYS.ARROW_RIGHT);
      await waitFor(() => expect(h.state.scrollX).toBeLessThan(startX));
      expect(h.state.scrollY).toBe(startY);
      release(KEYS.ARROW_RIGHT);
    });

    it("test_ac_2_arrow_left_increases_scrollX", async () => {
      const startX = h.state.scrollX;
      press(KEYS.ARROW_LEFT);
      await waitFor(() => expect(h.state.scrollX).toBeGreaterThan(startX));
      release(KEYS.ARROW_LEFT);
    });

    it("test_ac_2_arrow_down_decreases_scrollY", async () => {
      const startY = h.state.scrollY;
      press(KEYS.ARROW_DOWN);
      await waitFor(() => expect(h.state.scrollY).toBeLessThan(startY));
      release(KEYS.ARROW_DOWN);
    });

    it("test_ac_2_arrow_up_increases_scrollY", async () => {
      const startY = h.state.scrollY;
      press(KEYS.ARROW_UP);
      await waitFor(() => expect(h.state.scrollY).toBeGreaterThan(startY));
      release(KEYS.ARROW_UP);
    });

    it("test_ac_3_diagonal_changes_are_about_equal", async () => {
      const startX = h.state.scrollX;
      const startY = h.state.scrollY;
      press(KEYS.ARROW_RIGHT);
      press(KEYS.ARROW_DOWN);
      await waitFor(() => {
        expect(h.state.scrollX).toBeLessThan(startX - 5);
        expect(h.state.scrollY).toBeLessThan(startY - 5);
      });
      const dx = startX - h.state.scrollX;
      const dy = startY - h.state.scrollY;
      expect(Math.abs(dx - dy) / Math.max(dx, dy)).toBeLessThanOrEqual(0.2);
      release(KEYS.ARROW_RIGHT);
      release(KEYS.ARROW_DOWN);
    });

    it("test_ac_4_coasts_after_keyup_then_stops", async () => {
      press(KEYS.ARROW_RIGHT);
      await waitFor(() => expect(h.state.scrollX).toBeLessThan(-5));
      await sleep(100);
      release(KEYS.ARROW_RIGHT);
      const atRelease = h.state.scrollX;
      await waitFor(() => expect(pan().isActive).toBe(false), {
        timeout: 3000,
      });
      const settled = h.state.scrollX;
      expect(settled).toBeLessThan(atRelease);
      await sleep(100);
      expect(h.state.scrollX).toBe(settled);
    });

    it("test_ac_4_instant_tap_still_pans", async () => {
      const startX = h.state.scrollX;
      press(KEYS.ARROW_RIGHT);
      release(KEYS.ARROW_RIGHT); // keyup before any animation frame ran
      await waitFor(() => expect(pan().isActive).toBe(false), {
        timeout: 3000,
      });
      expect(startX - h.state.scrollX).toBeGreaterThan(10);
    });

    it("test_ac_6_ignored_when_typing_in_input_and_textarea", async () => {
      const startX = h.state.scrollX;
      for (const tag of ["input", "textarea"]) {
        const el = document.createElement(tag);
        document.body.appendChild(el);
        el.focus();
        act(() => {
          fireEvent.keyDown(el, { key: KEYS.ARROW_RIGHT });
        });
        expect(pan().isActive).toBe(false);
        el.remove();
      }
      await sleep(100);
      expect(h.state.scrollX).toBe(startX);
    });

    it("test_ac_7_ctrl_cmd_and_alt_modifiers_ignored", async () => {
      press(KEYS.ARROW_RIGHT, { ctrlKey: true });
      expect(pan().isActive).toBe(false);
      press(KEYS.ARROW_RIGHT, { metaKey: true });
      expect(pan().isActive).toBe(false);
      press(KEYS.ARROW_RIGHT, { altKey: true });
      expect(pan().isActive).toBe(false);
    });

    it("test_ac_8_repeat_without_initial_press_ignored_and_default_prevented", async () => {
      press(KEYS.ARROW_RIGHT, { repeat: true });
      expect(pan().isActive).toBe(false);

      const ev = press(KEYS.ARROW_RIGHT);
      expect(ev.defaultPrevented).toBe(true);
      expect(pan().isActive).toBe(true);
      release(KEYS.ARROW_RIGHT);
    });

    it("test_ac_8_repeat_keydown_is_default_prevented_while_held", async () => {
      press(KEYS.ARROW_RIGHT);
      const ev = press(KEYS.ARROW_RIGHT, { repeat: true });
      expect(ev.defaultPrevented).toBe(true);
      release(KEYS.ARROW_RIGHT);
    });

    it("test_ac_9_window_blur_resets_immediately", async () => {
      press(KEYS.ARROW_RIGHT);
      await waitFor(() => expect(h.state.scrollX).toBeLessThan(-1));
      expect(pan().isActive).toBe(true);
      act(() => {
        fireEvent.blur(window);
      });
      expect(pan().isActive).toBe(false);
      // Flush pending viewport setState updates so the baseline is not one update stale.
      await act(async () => {});
      const x = h.state.scrollX;
      await sleep(100);
      expect(h.state.scrollX).toBe(x);
    });

    it("test_ac_10_leaving_view_mode_stops_pan", async () => {
      press(KEYS.ARROW_RIGHT);
      await waitFor(() => expect(h.state.scrollX).toBeLessThan(-1));
      API.setAppState({ viewModeEnabled: false });
      expect(pan().isActive).toBe(false);
      // Flush pending viewport setState updates so the baseline is not one update stale.
      await act(async () => {});
      const x = h.state.scrollX;
      await sleep(100);
      expect(h.state.scrollX).toBe(x);
    });

    it("test_ac_11_unmount_cancels_animation", async () => {
      const key = pan().animationKey;
      press(KEYS.ARROW_RIGHT);
      expect(AnimationController.running(key)).toBe(true);
      act(() => {
        GlobalTestState.renderResult.unmount();
      });
      expect(AnimationController.running(key)).toBe(false);
    });

    it("test_ac_12_scroll_constraints_respected", async () => {
      API.setAppState({
        scrollX: 0,
        scrollY: 0,
        scrollConstraints: {
          x: 0,
          y: 0,
          width: 300,
          height: 1000,
          lockScroll: true,
          lockZoom: false,
          zoom: 1,
          overscroll: 0,
        },
      });
      // viewport is 200 wide, box 300 wide => scrollX >= -100
      press(KEYS.ARROW_RIGHT);
      await sleep(600);
      release(KEYS.ARROW_RIGHT);
      await waitFor(() => expect(pan().isActive).toBe(false), {
        timeout: 3000,
      });
      expect(h.state.scrollX).toBeGreaterThanOrEqual(-100.5);
      expect(h.state.scrollX).toBeLessThanOrEqual(0);
    });

    it("test_ac_14_ignored_when_element_link_selector_open", async () => {
      const rect = API.createElement({ type: "rectangle" });
      API.setElements([rect]);
      API.setAppState({
        openDialog: { name: "elementLinkSelector", sourceElementId: rect.id },
      });
      press(KEYS.ARROW_RIGHT);
      expect(pan().isActive).toBe(false);
    });
  });

  describe("edit mode", () => {
    beforeEach(async () => {
      await setup(false);
    });

    it("test_ac_5_no_pan_in_edit_mode_without_selection", async () => {
      const x = h.state.scrollX;
      const y = h.state.scrollY;
      press(KEYS.ARROW_RIGHT);
      expect(pan().isActive).toBe(false);
      await sleep(100);
      expect(h.state.scrollX).toBe(x);
      expect(h.state.scrollY).toBe(y);
      release(KEYS.ARROW_RIGHT);
    });

    it("test_ac_13_edit_mode_arrow_moves_selected_element", async () => {
      const rect = UI.createElement("rectangle", { x: 10, y: 10, size: 50 });
      const startX = rect.x;
      const scrollX = h.state.scrollX;
      Keyboard.keyPress(KEYS.ARROW_RIGHT);
      expect(h.elements[0].x).toBeGreaterThan(startX);
      expect(pan().isActive).toBe(false);
      await sleep(50);
      expect(h.state.scrollX).toBe(scrollX);
    });
  });
});
