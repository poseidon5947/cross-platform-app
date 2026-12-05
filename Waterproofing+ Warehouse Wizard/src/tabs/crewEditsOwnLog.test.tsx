// @vitest-environment jsdom
/**
 * Crew correct their own daily log, and everyone sees every log.
 *
 * Tara's decision, 27 November 2026, answering the V2 Permissions markup:
 * "let crew edit their own logs, leave delete with Managers (David Holloway,
 * Jesse Dares or Jordan Rogers)".
 *
 * Two separate things are pinned here, because they failed for two different
 * reasons:
 *
 *  - Editing was refused by the DATABASE, not the button. "manager updates
 *    daily logs" was the only UPDATE policy, so the app hid a control that
 *    would have failed anyway. 202611270001 adds "crew updates own daily
 *    logs"; these tests pin the screen half, that the owner is offered the
 *    edit and a non-owner is not.
 *
 *  - "See everyone's logs" was never a security boundary at all. The SELECT
 *    policy is auth.uid() is not null, so every signed-in phone had already
 *    downloaded every row - the app filtered them out on the client and
 *    showed the last five. These tests pin that the filter is gone.
 *
 * Delete stayed with admins on 27 November. Tara reversed that on 1 December
 * - "Managers can delete a log" - and the delete tests below moved with it.
 * See src/data/managerDeletesLog.test.ts for the half that actually blocked
 * it, which was never the button: the points reversal.
 */
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import React from "react";
import OperationsTabBoundary, { DailyLogDetail } from "./OperationsTabBoundary";
import type { AppState, DailyLog, User } from "../types";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const jesse = { id: "u2", name: "Jesse", role: "crew" } as unknown as User;
const bobby = { id: "u3", name: "Bobby", role: "crew" } as unknown as User;
const david = { id: "u1", name: "David Holloway", role: "admin" } as unknown as User;

const mkLog = (over: Partial<DailyLog> & { id: string }) => ({
  siteId: "s1", serviceId: "wp", date: "2026-11-19", materialsInstalled: "1",
  workCompleted: `work ${over.id}`, challenges: "", toDoNextTime: "next",
  completedByUserId: "u2", submittedByUserId: "u2", createdAt: "2026-11-19T20:06:17.000Z",
  ...over,
} as unknown as DailyLog);

const jesseLog = mkLog({ id: "log-jesse", workCompleted: "Sprayed the east wall" });
const bobbyLog = mkLog({ id: "log-bobby", submittedByUserId: "u3", completedByUserId: "u3", date: "2026-11-18", workCompleted: "Caulked eight windows" });

const state = {
  sites: [{ id: "s1", name: "Knappett - 2550 Quadra" }],
  services: [{ id: "wp", name: "Waterproofing", short: "WP" }],
  users: [david, jesse, bobby],
  materials: [], transactions: [], tools: [], trucks: [],
  dailyLogs: [jesseLog, bobbyLog], dailyLogMedia: [], pointsEvents: [],
  truckLogs: [], truckTasks: [], truckInventory: [], truckFiles: [],
  taskCompletions: [], maintenanceRequests: [], offlineQueue: [], crewPoolPoints: 0,
} as unknown as AppState;

let host: HTMLDivElement; let root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const noop = () => {};
const buttons = () => [...host.querySelectorAll("button")].map((node) => (node.textContent ?? "").trim());

const openLog = (log: DailyLog, viewer: User) => {
  act(() => {
    root.render(<DailyLogDetail state={state} log={log} role={viewer.role as never} userId={viewer.id}
      editDailyLog={noop} removeDailyLog={noop} openSheet={noop} />);
  });
  return buttons();
};

describe("who may edit a daily log", () => {
  it("offers the edit to the crew member who filed it", () => {
    const labels = openLog(jesseLog, jesse);
    expect(labels).toContain("Edit this log");
  });

  it("does not offer it to a crew member who filed something else", () => {
    // Bobby can now SEE Jesse's log. That must not become editing it.
    const labels = openLog(jesseLog, bobby);
    expect(labels).not.toContain("Edit this log");
  });

  it("still offers a manager the edit on someone else's log", () => {
    const manager = { id: "u9", name: "Manager", role: "manager" } as unknown as User;
    const labels = openLog(jesseLog, manager);
    expect(labels).toContain("Edit this log");
  });

  it("tells the crew member what the form will not let them change", () => {
    openLog(jesseLog, jesse);
    // Date, job and service are read-only because transactions match a log on
    // job + service + calendar day; saying so beats a field that ignores taps.
    expect(host.textContent).toContain("The date, job and service stay as they are");
  });

  it("does not show that note to a manager, who is not restricted", () => {
    const manager = { id: "u9", name: "Manager", role: "manager" } as unknown as User;
    openLog(jesseLog, manager);
    expect(host.textContent).not.toContain("The date, job and service stay as they are");
  });
});

describe("who may delete a daily log", () => {
  const manager = { id: "u9", name: "Manager", role: "manager" } as unknown as User;

  it("is still offered to an admin", () => {
    expect(openLog(jesseLog, david)).toContain("Delete this log");
  });

  it("is offered to a manager (Tara, 1 December)", () => {
    expect(openLog(jesseLog, manager)).toContain("Delete this log");
  });

  it("is not offered to the crew member who filed the log", () => {
    // Crew correct their own entry; they do not remove it. An edit is what
    // was wanted almost every time a deletion was asked for.
    expect(openLog(jesseLog, jesse)).not.toContain("Delete this log");
  });

  it("is not offered to crew on somebody else's log either", () => {
    expect(openLog(bobbyLog, jesse)).not.toContain("Delete this log");
  });

  it("warns a manager what else goes with it before they confirm", () => {
    // The 5 points and the photos are the part nobody expects from a button
    // that only says Delete, and a manager has not had this button before.
    openLog(jesseLog, manager);
    const button = [...host.querySelectorAll("button")].find((node) => (node.textContent ?? "").trim() === "Delete this log");
    act(() => { button!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(host.textContent).toContain("takes back the 5 points");
    expect(host.textContent).toContain("cannot be undone");
  });
});

describe("everyone sees every log", () => {
  const renderTab = (user: User) => {
    act(() => root.render(
      <OperationsTabBoundary
        activeTab={"log" as never} state={state} role={user.role as never} currentUser={user} userId={user.id}
        toggleTask={noop} openSheet={noop} saveMaterial={noop} setExactCount={noop} setTab={noop}
        submitTransactions={noop} submitDailyLog={noop} saveSite={noop} saveTool={noop} saveTruck={noop}
        saveTruckRecord={noop} setTruckInventory={noop} addTruckFile={noop} removeTruckFile={noop}
        saveTask={noop} removeTask={noop} submitMaintenance={noop} respondMaintenance={noop}
        editMaintenance={noop} editDailyLog={noop} removeDailyLog={noop} retireRecord={noop}
        onFocusHandled={noop}
      />,
    ));
    return host.textContent ?? "";
  };

  it("shows a crew member a colleague's log, not only their own", () => {
    const text = renderTab(jesse);
    expect(text).toContain("Sprayed the east wall");
    expect(text).toContain("Caulked eight windows");
  });

  it("calls the section All daily logs for the crew too", () => {
    expect(renderTab(jesse)).toContain("All daily logs");
    expect(renderTab(jesse)).not.toContain("Your recent daily logs");
  });

  it("keeps a way back to just your own", () => {
    renderTab(jesse);
    const mine = [...host.querySelectorAll("button")].find((node) => (node.textContent ?? "").trim() === "Only mine");
    expect(mine).toBeTruthy();
    act(() => { mine!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(host.textContent).toContain("Sprayed the east wall");
    expect(host.textContent).not.toContain("Caulked eight windows");
  });

  it("gives the crew the month filter that was manager-only", () => {
    renderTab(jesse);
    expect(host.querySelector('input[type="month"]')).toBeTruthy();
  });
});
