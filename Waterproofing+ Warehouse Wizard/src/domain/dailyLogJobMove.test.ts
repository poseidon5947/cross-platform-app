/**
 * Moving a daily log to a different job.
 *
 * Tara, 4 December 2026: "I just filled out a log but didn't realize until
 * after i clicked save that I had selected the wrong job. As it sits right now
 * the edit log feature lets me edit everything except the job name and we
 * can't delete daily logs because product inventory is affected."
 *
 * The job was pinned because material lines carry no foreign key to the log -
 * they are found by job, service and date - so moving the log alone leaves
 * them behind and the log then reports no materials at all. These pin the rule
 * that makes the move safe: the lines come too, and the two shapes of day
 * where "which log do these lines belong to?" has no answer are refused rather
 * than guessed at, because the CFO reconciles job costs from those lines.
 */
import { describe, expect, it } from "vitest";
import { planDailyLogJobMove } from "./business";
import type { AppState, DailyLog, Transaction } from "../types";

const QUADRA = "site-quadra";
const ETRO = "site-etro";

const log = (over: Partial<DailyLog> = {}): DailyLog => ({
  id: "log1", siteId: QUADRA, serviceId: "wp", date: "2026-12-04",
  materialsInstalled: "", workCompleted: "20 ground anchor patches", challenges: "",
  toDoNextTime: "7 remaining ground anchors", completedByUserId: "u1",
  submittedByUserId: "u1", createdAt: "2026-12-04T19:35:26.000Z",
  ...over,
} as DailyLog);

const line = (over: Partial<Transaction> & { id: string }): Transaction => ({
  materialId: "m1", qty: 1, type: "use", siteId: QUADRA, serviceId: "wp",
  userId: "u1", ts: "2026-12-04T12:35:25.888+00:00",
  ...over,
} as Transaction);

const stateWith = (logs: DailyLog[], transactions: Transaction[]) =>
  ({ dailyLogs: logs, transactions } as unknown as AppState);

describe("the lines that travel with the log", () => {
  it("takes the lines booked against the job, service and day it is leaving", () => {
    const subject = log();
    const plan = planDailyLogJobMove(
      stateWith([subject], [line({ id: "t1" }), line({ id: "t2", qty: 0.25 })]),
      subject, ETRO);
    expect(plan.ok).toBe(true);
    expect(plan.ok && plan.lines.map((item) => item.id)).toEqual(["t1", "t2"]);
  });

  it("leaves behind a line on the same job and day under another service", () => {
    // Two crews on one job in one day is ordinary. Their lines must not cross.
    const subject = log();
    const plan = planDailyLogJobMove(
      stateWith([subject], [line({ id: "t1" }), line({ id: "other", serviceId: "clk" })]),
      subject, ETRO);
    expect(plan.ok && plan.lines.map((item) => item.id)).toEqual(["t1"]);
  });

  it("leaves behind a line from another day on the same job", () => {
    const subject = log();
    const plan = planDailyLogJobMove(
      stateWith([subject], [line({ id: "t1" }), line({ id: "yesterday", ts: "2026-12-03T12:00:00+00:00" })]),
      subject, ETRO);
    expect(plan.ok && plan.lines.map((item) => item.id)).toEqual(["t1"]);
  });

  it("moves a log that had no material lines at all", () => {
    const subject = log();
    const plan = planDailyLogJobMove(stateWith([subject], []), subject, ETRO);
    expect(plan.ok).toBe(true);
    expect(plan.ok && plan.lines).toEqual([]);
  });
});

describe("the days it refuses to move", () => {
  it("refuses when the destination already has a log for that service and day", () => {
    // Both logs would then match one pool of lines and each would report the
    // other's materials as its own.
    const subject = log();
    const plan = planDailyLogJobMove(
      stateWith([subject, log({ id: "log2", siteId: ETRO })], [line({ id: "t1" })]),
      subject, ETRO);
    expect(plan).toEqual({ ok: false, reason: "destination-taken" });
  });

  it("refuses even when this log has nothing to bring, because the clash runs both ways", () => {
    // The destination log's own lines would start showing on the moved log.
    const subject = log();
    const plan = planDailyLogJobMove(
      stateWith([subject, log({ id: "log2", siteId: ETRO })], []),
      subject, ETRO);
    expect(plan).toEqual({ ok: false, reason: "destination-taken" });
  });

  it("allows it when the destination's log that day is a different service", () => {
    const subject = log();
    const plan = planDailyLogJobMove(
      stateWith([subject, log({ id: "log2", siteId: ETRO, serviceId: "clk" })], [line({ id: "t1" })]),
      subject, ETRO);
    expect(plan.ok).toBe(true);
  });

  it("allows it when the destination's log is on another day", () => {
    const subject = log();
    const plan = planDailyLogJobMove(
      stateWith([subject, log({ id: "log2", siteId: ETRO, date: "2026-11-30" })], [line({ id: "t1" })]),
      subject, ETRO);
    expect(plan.ok).toBe(true);
  });

  it("refuses to rob a second log sitting on the job it is leaving", () => {
    // The lines match both logs equally; there is no way to tell whose work
    // they were, so taking them would strip the log left behind.
    const subject = log();
    const plan = planDailyLogJobMove(
      stateWith([subject, log({ id: "log2" })], [line({ id: "t1" })]),
      subject, ETRO);
    expect(plan).toEqual({ ok: false, reason: "shared-day" });
  });

  it("allows that same move when there are no lines to divide", () => {
    const subject = log();
    const plan = planDailyLogJobMove(stateWith([subject, log({ id: "log2" })], []), subject, ETRO);
    expect(plan.ok).toBe(true);
  });

  it("does not mistake the log itself for a second log on the day", () => {
    // Comparing on job, service and date alone matches the log being moved,
    // which would refuse every single move ever attempted.
    const subject = log();
    const plan = planDailyLogJobMove(stateWith([subject], [line({ id: "t1" })]), subject, ETRO);
    expect(plan.ok).toBe(true);
  });
});
