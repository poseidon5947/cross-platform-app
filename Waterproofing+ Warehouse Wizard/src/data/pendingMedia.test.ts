/**
 * Photos must survive everything that used to lose them.
 *
 * Tara, 30 November: "the crew can't add any photos now." Signing in as a crew
 * member on the live app the same day showed the upload path itself is
 * healthy - storage answered 200, the row inserted 201, nothing was being
 * rejected. The photos were being lost before they were ever sent: a log filed
 * without signal went into a localStorage queue that cannot hold a File, and
 * an upload in flight died with the tab.
 *
 * These cover the half that decides whether a photo is kept or dropped. The
 * IndexedDB wrapper itself is not covered - jsdom has no IndexedDB and this
 * project has no shim - which is exactly why the logic lives behind a store
 * interface instead of inside the database calls.
 */
import { describe, expect, it, vi } from "vitest";
import {
  drainPendingMedia,
  memoryPendingMediaStore,
  pendingMediaNotice,
  savePendingMedia,
  type PendingMedia,
} from "./pendingMedia";

const file = (name: string) => new File([name], name, { type: "image/jpeg" });

describe("saving photos before they are sent", () => {
  it("writes every picked file against the log id", async () => {
    const store = memoryPendingMediaStore();
    const saved = await savePendingMedia(store, "log-1", [file("a.jpg"), file("b.jpg")]);
    expect(saved).toHaveLength(2);
    const rows = await store.all();
    expect(rows.map((r) => r.dailyLogId)).toEqual(["log-1", "log-1"]);
    expect(rows.map((r) => r.file.name).sort()).toEqual(["a.jpg", "b.jpg"]);
  });

  it("gives each one its own id so two photos never collide", async () => {
    const store = memoryPendingMediaStore();
    const saved = await savePendingMedia(store, "log-1", [file("same.jpg"), file("same.jpg")]);
    expect(new Set(saved.map((s) => s.id)).size).toBe(2);
    expect(await store.all()).toHaveLength(2);
  });
});

describe("draining what the phone is holding", () => {
  it("uploads everything and keeps nothing once the server has it", async () => {
    const store = memoryPendingMediaStore();
    await savePendingMedia(store, "log-1", [file("a.jpg"), file("b.jpg")]);
    const upload = vi.fn().mockResolvedValue(undefined);

    const result = await drainPendingMedia(store, upload);

    expect(result).toEqual({ uploaded: 2, pending: 0 });
    expect(upload).toHaveBeenCalledTimes(2);
    expect(await store.all()).toEqual([]);
  });

  it("KEEPS a photo whose upload failed - this is the whole point", async () => {
    // A log still sitting in the offline queue has no row for the media to
    // point at, so the insert fails the foreign key. Throwing the photo away
    // there is what lost them.
    const store = memoryPendingMediaStore();
    await savePendingMedia(store, "log-queued", [file("a.jpg")]);
    const upload = vi.fn().mockRejectedValue(new Error("violates foreign key constraint"));

    const result = await drainPendingMedia(store, upload);

    expect(result).toEqual({ uploaded: 0, pending: 1 });
    expect(await store.all()).toHaveLength(1);
  });

  it("goes up on a later attempt once the log has synced", async () => {
    const store = memoryPendingMediaStore();
    await savePendingMedia(store, "log-queued", [file("a.jpg")]);
    await drainPendingMedia(store, vi.fn().mockRejectedValue(new Error("no row")));
    expect(await store.all()).toHaveLength(1);

    const second = await drainPendingMedia(store, vi.fn().mockResolvedValue(undefined));
    expect(second).toEqual({ uploaded: 1, pending: 0 });
    expect(await store.all()).toEqual([]);
  });

  it("keeps only the ones that failed when some succeed", async () => {
    const store = memoryPendingMediaStore();
    await savePendingMedia(store, "log-1", [file("good.jpg"), file("bad.jpg")]);
    const upload = vi.fn(async (_id: string, f: File) => {
      if (f.name === "bad.jpg") throw new Error("connection lost");
    });

    const result = await drainPendingMedia(store, upload);

    expect(result).toEqual({ uploaded: 1, pending: 1 });
    const left = await store.all();
    expect(left.map((r) => r.file.name)).toEqual(["bad.jpg"]);
  });

  it("sends the oldest first, so a log is not half-attached out of order", async () => {
    const order: string[] = [];
    const rows: PendingMedia[] = [
      { id: "2", dailyLogId: "log", file: file("newer.jpg"), queuedAt: "2026-11-30T10:00:00.000Z" },
      { id: "1", dailyLogId: "log", file: file("older.jpg"), queuedAt: "2026-11-29T10:00:00.000Z" },
    ];
    const store = memoryPendingMediaStore(rows);

    await drainPendingMedia(store, async (_id, f) => { order.push(f.name); });

    expect(order).toEqual(["older.jpg", "newer.jpg"]);
  });

  it("reports progress so the banner can count up", async () => {
    const store = memoryPendingMediaStore();
    await savePendingMedia(store, "log-1", [file("a.jpg"), file("b.jpg")]);
    const seen: Array<[number, number]> = [];

    await drainPendingMedia(store, vi.fn().mockResolvedValue(undefined), {
      onProgress: (done, total) => seen.push([done, total]),
    });

    expect(seen).toEqual([[0, 2], [1, 2], [2, 2]]);
  });

  it("does nothing and says so when the phone is holding nothing", async () => {
    const result = await drainPendingMedia(memoryPendingMediaStore(), vi.fn());
    expect(result).toEqual({ uploaded: 0, pending: 0 });
  });
});

describe("what the crew are told", () => {
  it("says nothing when there is nothing waiting", () => {
    expect(pendingMediaNotice(0)).toBe("");
  });

  it("promises the photo goes up on its own, so nobody re-submits the log", () => {
    // Re-submitting a log to carry its photos is what put the duplicate
    // entries in the data that Tara spent 23 November untangling.
    expect(pendingMediaNotice(1)).toContain("do not need to add it again");
    expect(pendingMediaNotice(3)).toContain("3 photos");
    expect(pendingMediaNotice(3)).toContain("do not need to add them again");
  });
});
