/**
 * The order the job move is written in.
 *
 * Two writes, no transaction around them: the material lines, then the log. If
 * it stops half way the order decides whether a retry can fix it.
 *
 *  - log first, lines second: the log is on the new job and its materials are
 *    stranded on the old one. Re-running recomputes the lines from the log's
 *    CURRENT job, finds none, and moves nothing. It stays broken.
 *  - lines first, log second: the lines are already on the destination and the
 *    log has not moved. Re-running finds an empty line list - they are no
 *    longer on the log's job - and simply moves the log. The retry lands on
 *    the right state by itself.
 *
 * So the order is the whole safety property, and nothing about the result
 * shows it. Hence this file.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import type { DailyLog } from "../types";

type Write = { table: string; patch: Record<string, unknown> };

const { writes, selectMock } = vi.hoisted(() => {
  const writes: Write[] = [];
  return {
    writes,
    selectMock: vi.fn(async (): Promise<{ data: { id: string }[] | null; error: unknown }> => ({ data: [{ id: "row" }], error: null })),
  };
});

vi.mock("../integrations/supabase", () => ({
  supabase: {
    from: (table: string) => ({
      update: (patch: Record<string, unknown>) => {
        writes.push({ table, patch });
        return { eq: () => ({ select: selectMock }) };
      },
    }),
  },
  isSupabaseConfigured: () => true,
}));

import { moveDailyLogToJob } from "./repo";

const log = {
  id: "log1", siteId: "site-etro", serviceId: "wp", date: "2026-12-04",
  materialsInstalled: "", workCompleted: "20 ground anchor patches", challenges: "",
  toDoNextTime: "7 remaining", completedByUserId: "u1", submittedByUserId: "u1",
  createdAt: "2026-12-04T19:35:26.000Z",
} as unknown as DailyLog;

describe("writing a job move", () => {
  beforeEach(() => { writes.length = 0; selectMock.mockClear(); });

  it("moves the material lines before the log", async () => {
    await moveDailyLogToJob(log, ["t1", "t2"]);
    expect(writes.map((write) => write.table)).toEqual(["transactions", "transactions", "daily_logs"]);
  });

  it("puts every line on the log's new job", async () => {
    await moveDailyLogToJob(log, ["t1", "t2"]);
    for (const write of writes.filter((item) => item.table === "transactions")) {
      expect(write.patch).toEqual({ site_id: "site-etro" });
    }
  });

  it("changes nothing but the job on a line - not the quantity, date or type", async () => {
    await moveDailyLogToJob(log, ["t1"]);
    expect(Object.keys(writes[0].patch)).toEqual(["site_id"]);
  });

  it("still moves the log when there are no lines to bring", async () => {
    await moveDailyLogToJob(log, []);
    expect(writes.map((write) => write.table)).toEqual(["daily_logs"]);
  });

  it("stops before the log if a line is refused, so a retry can finish it", async () => {
    // An update that matches no rows is a refusal, not a success - see
    // transactionUpdate.test.ts. Carrying on would move the log and leave that
    // line behind on the old job for good.
    selectMock.mockResolvedValueOnce({ data: [], error: null });
    await expect(moveDailyLogToJob(log, ["t1", "t2"])).rejects.toThrow(/did not save/i);
    expect(writes.map((write) => write.table)).toEqual(["transactions"]);
  });

  it("reports a refusal on the log itself", async () => {
    selectMock.mockResolvedValueOnce({ data: [{ id: "t1" }], error: null });
    selectMock.mockResolvedValueOnce({ data: [], error: null });
    await expect(moveDailyLogToJob(log, ["t1"])).rejects.toThrow(/only a manager/i);
  });
});
