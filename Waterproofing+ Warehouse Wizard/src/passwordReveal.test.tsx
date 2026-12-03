// @vitest-environment jsdom
/**
 * Being able to see the password you are typing.
 *
 * Tara, 2 December 2026: "Passwords - need to be able to see what we're typing
 * in", against a screenshot of the set-your-own-password screen shipped on the
 * 1st. Fifteen people were picking a new password on a phone, outdoors, from a
 * box showing nothing but dots.
 *
 * The case that matters most is the last one. Flipping an input to type="text"
 * hands it to the phone's ordinary-prose keyboard, which capitalises the first
 * letter and autocorrects the rest - so "show me what I typed" could quietly
 * change the password being set, and lock the person out the next morning with
 * a capital they never typed. The overrides have to hold in BOTH states.
 */
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import React from "react";
import { PasswordField } from "./App";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (value = "northwall2026") => {
  act(() => {
    root.render(<PasswordField label="Your new password" autoComplete="new-password" value={value} onChange={() => {}} />);
  });
  return {
    input: () => host.querySelector("input")!,
    toggle: () => host.querySelector("button")!,
  };
};

const click = (node: HTMLElement) => act(() => { node.dispatchEvent(new MouseEvent("click", { bubbles: true })); });

describe("the show/hide toggle", () => {
  it("starts hidden", () => {
    const { input, toggle } = render();
    expect(input().getAttribute("type")).toBe("password");
    expect(toggle().textContent).toBe("Show");
  });

  it("reveals the password when tapped", () => {
    const { input, toggle } = render();
    click(toggle());
    expect(input().getAttribute("type")).toBe("text");
    expect(toggle().textContent).toBe("Hide");
  });

  it("hides it again", () => {
    const { input, toggle } = render();
    click(toggle());
    click(toggle());
    expect(input().getAttribute("type")).toBe("password");
    expect(toggle().textContent).toBe("Show");
  });

  it("does not change what is in the box", () => {
    const { input, toggle } = render("northwall2026");
    click(toggle());
    expect((input() as HTMLInputElement).value).toBe("northwall2026");
  });

  it("says which state it is in, for a screen reader", () => {
    const { toggle } = render();
    expect(toggle().getAttribute("aria-pressed")).toBe("false");
    click(toggle());
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
  });

  it("is not a submit button", () => {
    // Inside a <form>, a button with no type submits it - so tapping "Show"
    // would try to save a half-typed password.
    expect(render().toggle().getAttribute("type")).toBe("button");
  });

  it("labels the input, so tapping the label focuses the box", () => {
    const { input } = render();
    const label = host.querySelector("label")!;
    expect(label.getAttribute("for")).toBe(input().getAttribute("id"));
    expect(input().getAttribute("id")).toBeTruthy();
  });
});

describe("the phone keyboard cannot alter a revealed password", () => {
  for (const [state, taps] of [["hidden", 0], ["revealed", 1]] as const) {
    it(`keeps autocapitalise, autocorrect and spellcheck off while ${state}`, () => {
      const { input, toggle } = render();
      for (let i = 0; i < taps; i += 1) click(toggle());
      expect(input().getAttribute("autocapitalize")).toBe("none");
      expect(input().getAttribute("autocorrect")).toBe("off");
      expect(input().getAttribute("spellcheck")).toBe("false");
    });
  }
});
