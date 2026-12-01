/**
 * Picking a personal password.
 *
 * Tara, 1 December: "On next login can you ask each crew member to reset their
 * password so everything is tracked properly?" Confirmed on 30 November that
 * `waterproof_it` signs in to three different crew accounts, so until people
 * have their own, every record in the apps names an account rather than a
 * person.
 *
 * The case that matters most is the last one: someone typing the password off
 * the sheet again, which would leave them exactly where they started while
 * looking like they had complied.
 */
import { describe, expect, it } from "vitest";
import { MIN_PASSWORD_LENGTH, SHARED_PASSWORDS, passwordProblem } from "./password";

describe("choosing a new password", () => {
  it("accepts an ordinary one", () => {
    expect(passwordProblem("northwall2026", "northwall2026")).toBe("");
  });

  it("asks for something when nothing is typed", () => {
    expect(passwordProblem("", "")).toBe("Type a new password.");
    expect(passwordProblem("   ", "   ")).toBe("Type a new password.");
  });

  it("says how short it is rather than just refusing", () => {
    const problem = passwordProblem("short", "short");
    expect(problem).toContain(String(MIN_PASSWORD_LENGTH));
    expect(problem).toContain("5");
  });

  it("refuses the shared password from the sheet", () => {
    for (const shared of SHARED_PASSWORDS) {
      expect(passwordProblem(shared, shared)).toContain("Pick one only you know");
    }
  });

  it("refuses it whatever the capitals", () => {
    // Retyping it as Waterproof_IT is the obvious way to satisfy a checker
    // while changing nothing at all.
    expect(passwordProblem("Waterproof_IT", "Waterproof_IT")).toContain("Pick one only you know");
    expect(passwordProblem("WATERPROOF_ADMIN", "WATERPROOF_ADMIN")).toContain("Pick one only you know");
  });

  it("catches a mistyped confirmation", () => {
    expect(passwordProblem("northwall2026", "northwall2025")).toBe("The two passwords do not match.");
  });

  it("checks length before it checks the match, so the advice is the useful one", () => {
    expect(passwordProblem("abc", "xyz")).toContain("at least");
  });

  it("compares the confirmation exactly, spaces and all", () => {
    // A trailing space is invisible and would lock somebody out of their own
    // account on the next sign in.
    expect(passwordProblem("northwall2026", "northwall2026 ")).toBe("The two passwords do not match.");
  });
});
