/**
 * Managers delete a daily log.
 *
 * Tara, 1 December 2026: "Managers can delete a log." Until now the button was
 * admin-only, and the reason was not the button at all - the database has
 * allowed managers to delete since 202611070001 ("manager deletes daily logs"
 * using is_manager()). What actually blocked it was the points.
 *
 * Deleting a log reverses the 5 points it earned, and the client does that
 * BEFORE it deletes the row, so a refused reversal cannot leave a log gone and
 * still paid for. That reversal went out as kind "manual_adjust", which
 * award-points answers with 403 for anyone but an admin. A manager pressing
 * Delete would have got an error and an untouched log.
 *
 * The fix is not to let managers call manual_adjust: that endpoint writes any
 * number of points to any person, so it would have handed four managers the
 * ability to award themselves whatever they liked. The reversal gets its own
 * kind instead, and these pin that the right one goes over the wire - the
 * routing is the whole change, so a regression here is silent and only shows
 * up as a manager being refused in a parkade.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import type { PointsEvent } from "../types";

type InvokeBody = { kind: string; ref: string; points: number; crewMemberId: string };

const { invokeMock } = vi.hoisted(() => ({
  // Typed so `tsc -b` checks the assertions below - vitest alone does not, and
  // an untyped mock makes every call site `never`.
  invokeMock: vi.fn(async (_name: string, _options: { body: InvokeBody }) => ({ data: { ok: true }, error: null })),
}));

vi.mock("../integrations/supabase", () => ({
  supabase: { functions: { invoke: invokeMock } },
  isSupabaseConfigured: () => true,
}));

import { persistPoints } from "./repo";

const event = (over: Partial<PointsEvent>): PointsEvent => ({
  id: "pe1",
  userId: "u2",
  type: "manual_adjust",
  points: -5,
  reason: "Daily log deleted",
  ref: "dailylog-removed:log-1",
  ts: "2026-12-01T18:00:00.000Z",
  ...over,
} as PointsEvent);

const kindSent = () => invokeMock.mock.calls[0]?.[1]?.body?.kind;

describe("reversing a deleted log's points", () => {
  beforeEach(() => invokeMock.mockClear());

  it("goes out as its own kind, not as a manual adjustment", async () => {
    await persistPoints([event({})]);
    expect(kindSent()).toBe("daily_log_removal");
  });

  it("is routed on the ref, so the stored event stays a manual_adjust", async () => {
    // The ledger and every reader of points_events still see manual_adjust;
    // only the way in is different. Routing on the type instead would have
    // caught every other manual adjustment with it.
    const reversal = event({});
    await persistPoints([reversal]);
    expect(reversal.type).toBe("manual_adjust");
    expect(invokeMock.mock.calls[0]?.[1]?.body?.ref).toBe("dailylog-removed:log-1");
  });

  it("carries the points the log was actually paid", async () => {
    await persistPoints([event({ points: -5 })]);
    expect(invokeMock.mock.calls[0]?.[1]?.body?.points).toBe(-5);
  });
});

describe("the other point kinds are untouched", () => {
  beforeEach(() => invokeMock.mockClear());

  it("still routes a streak reversal to streak_reversal", async () => {
    await persistPoints([event({ ref: "u2:2026-12-01", points: -25, reason: "Reversed streak bonus" })]);
    expect(kindSent()).toBe("streak_reversal");
  });

  it("still routes the award itself to daily_log_entry", async () => {
    await persistPoints([event({ type: "daily_log_entry" as never, ref: "dailylog:log-1", points: 5, reason: "Daily log entry submitted" })]);
    expect(kindSent()).toBe("daily_log_entry");
  });

  it("does not catch an ordinary manual adjustment", async () => {
    // "dailylog-removed:" is the whole test - a ref that merely mentions a log
    // must not be routed to an endpoint that only knows how to reverse one.
    await persistPoints([event({ ref: "adjust:2026-12-01", points: 20, reason: "Bonus for the Quadra callout" })]);
    expect(kindSent()).toBe("manual_adjust");
  });
});
