// @vitest-environment jsdom
/**
 * Photos on a daily log, shown as photos.
 *
 * Tara, 2 December 2026: "We would like to be able to see a PREVIEW of the
 * photo when it is uploaded / It would be nice to see the photo where it says
 * PHOTO 1."
 *
 * It said "Photo 1" because the daily-log bucket is private: there is no
 * permanent address to put in an <img>, so every picture needs a link minted
 * on view. These pin the two things that matter about replacing those buttons
 * with pictures:
 *
 *  - the links are minted in ONE request for the whole strip, not one per
 *    photo, because a log with eight photos on a parkade signal is exactly
 *    where this gets used; and
 *  - a photo that cannot be shown still has to be reachable. A blank tile or a
 *    broken-image icon reads as a lost photo, and believing photos were lost
 *    is what had the crew filing the same log twice.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import React from "react";
import type { AppState, DailyLog, DailyLogMedia, User } from "../types";

const { signedUrlsMock, signedUrlMock } = vi.hoisted(() => ({
  signedUrlsMock: vi.fn(async (_keys: string[]): Promise<Record<string, string>> => ({})),
  signedUrlMock: vi.fn(async (_key: string): Promise<string> => "https://example.test/one.jpg"),
}));

vi.mock("../data/repo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../data/repo")>()),
  dailyLogMediaSignedUrls: signedUrlsMock,
  dailyLogMediaSignedUrl: signedUrlMock,
}));

import { DailyLogDetail } from "./OperationsTabBoundary";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const david = { id: "u1", name: "David", role: "crew" } as unknown as User;

const log = {
  id: "log-1", siteId: "s1", serviceId: "wp", date: "2026-11-19",
  materialsInstalled: "", workCompleted: "Sprayed north, west, and south walls",
  challenges: "", toDoNextTime: "next", completedByUserId: "u1",
  submittedByUserId: "u1", createdAt: "2026-11-19T20:06:17.000Z",
} as unknown as DailyLog;

const media = (over: Partial<DailyLogMedia> & { id: string }): DailyLogMedia => ({
  dailyLogId: "log-1", storageKey: `key/${over.id}`, kind: "photo",
  createdAt: "2026-11-19T20:07:00.000Z", ...over,
} as DailyLogMedia);

const stateWith = (items: DailyLogMedia[]) => ({
  sites: [{ id: "s1", name: "Kinetic Design-build Ltd:Discovery Street KDB" }],
  services: [{ id: "wp", name: "Waterproofing", short: "WP" }],
  users: [david], materials: [], transactions: [], tools: [], trucks: [],
  dailyLogs: [log], dailyLogMedia: items, pointsEvents: [],
  truckLogs: [], truckTasks: [], truckInventory: [], truckFiles: [],
  taskCompletions: [], maintenanceRequests: [], offlineQueue: [], crewPoolPoints: 0,
} as unknown as AppState);

let host: HTMLDivElement; let root: Root;
beforeEach(() => {
  signedUrlsMock.mockClear(); signedUrlMock.mockClear();
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const show = async (items: DailyLogMedia[]) => {
  await act(async () => {
    root.render(<DailyLogDetail state={stateWith(items)} log={log} role={"crew" as never} userId="u1" />);
  });
  await act(async () => { await Promise.resolve(); });
};

const images = () => [...host.querySelectorAll("img")];
const buttonLabels = () => [...host.querySelectorAll("button")].map((n) => (n.textContent ?? "").trim());

describe("the photos on a log", () => {
  it("shows the picture instead of the words 'Photo 1'", async () => {
    signedUrlsMock.mockResolvedValueOnce({ "key/m1": "https://example.test/m1.jpg" });
    await show([media({ id: "m1" })]);
    expect(images().map((img) => img.getAttribute("src"))).toContain("https://example.test/m1.jpg");
    expect(buttonLabels()).not.toContain("Photo 1");
  });

  it("asks for the whole strip in one request", async () => {
    signedUrlsMock.mockResolvedValueOnce({});
    await show([media({ id: "m1" }), media({ id: "m2" }), media({ id: "m3" })]);
    expect(signedUrlsMock).toHaveBeenCalledTimes(1);
    expect(signedUrlsMock).toHaveBeenCalledWith(["key/m1", "key/m2", "key/m3"]);
  });

  it("still names the photo for anyone who cannot see it", async () => {
    signedUrlsMock.mockResolvedValueOnce({ "key/m1": "https://example.test/m1.jpg" });
    await show([media({ id: "m1" })]);
    expect(images()[0]?.getAttribute("alt")).toBe("Photo 1");
  });

  it("falls back to a button when the link cannot be minted", async () => {
    // No signal, or an expired link. The photo must still be reachable.
    signedUrlsMock.mockRejectedValueOnce(new Error("offline"));
    await show([media({ id: "m1" })]);
    expect(images()).toHaveLength(0);
    expect(buttonLabels()).toContain("Photo 1");
  });

  it("leaves a video as a button rather than a broken picture", async () => {
    signedUrlsMock.mockResolvedValueOnce({ "key/v1": "https://example.test/v1.mp4" });
    await show([media({ id: "v1", kind: "video" })]);
    expect(images()).toHaveLength(0);
    expect(buttonLabels()).toContain("Video 1");
  });

  it("numbers them the way the crew would count them", async () => {
    signedUrlsMock.mockResolvedValueOnce({});
    await show([media({ id: "m1" }), media({ id: "m2" })]);
    expect(buttonLabels()).toEqual(expect.arrayContaining(["Photo 1", "Photo 2"]));
  });

  it("asks for nothing when the log has no photos", async () => {
    await show([]);
    expect(signedUrlsMock).not.toHaveBeenCalled();
  });
});
