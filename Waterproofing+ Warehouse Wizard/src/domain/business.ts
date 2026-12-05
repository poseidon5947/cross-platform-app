import type {
  AppState,
  DailyLog,
  MaintenanceRequest,
  MaintenanceTargetType,
  Material,
  OfflineCommand,
  PointsEvent,
  ServiceId,
  Site,
  Streak,
  TaskCompletion,
  TaskFrequency,
  Transaction,
  Truck,
  TruckLog,
  TruckTask,
  TxType,
  ToolItem,
  User,
} from "../types";
import { canonicalWarehouseRef, legacyOrCanonicalRefs } from "./pointsAwardPolicy";
import type { MaterialUnit } from "../types";

const VANCOUVER_TZ = "America/Vancouver";
const DAY_MS = 86_400_000;
const DAILY_100_POINTS = 25;
const STREAK_BONUS_POINTS = 25;

export const ALLOWED_MATERIAL_UNITS: MaterialUnit[] = ["Unit", "Roll", "Drum", "Box", "Sausage"];

export function id(prefix: string) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * The crew sign in with the username from the credentials sheet.
 *
 * Supabase Auth only knows email addresses, so a bare username gets the
 * company domain appended. A full address still works for anyone who types
 * one. Trimming matters more than it looks: these are pasted out of a
 * spreadsheet, and one trailing space reads back as "Invalid login
 * credentials" with nothing on screen to explain it.
 */
export const COMPANY_EMAIL_DOMAIN = "vanislecoatings.com";

/**
 * Usernames whose account was created under a different address.
 *
 * The sign-in sheet gives everyone a username and the account is almost always
 * `username@vanislecoatings.com`, so the default below is a plain domain
 * append. Tara is the exception - her account predates the sheet and lives at
 * ops@, so typing the username from her own sheet would have failed on launch
 * morning with "invalid login credentials" and no clue why.
 */
const USERNAME_ALIASES: Record<string, string> = {
  tclark: "ops",
  // Vitalli came back onto the sign-in sheet as "vs" after being marked a
  // leaver. Pointing the new username at the account they already have keeps
  // their history in one place instead of creating a second person.
  vs: "vitalli",
};

export function loginEmailFor(input: string, domain = COMPANY_EMAIL_DOMAIN) {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return "";
  if (trimmed.includes("@")) return trimmed;
  return `${USERNAME_ALIASES[trimmed] ?? trimmed}@${domain}`;
}

/**
 * The materials a crew member should see for the service they picked.
 *
 * Two fallbacks, both there so a half-filled mapping never hides real stock:
 * if nothing is mapped to this service yet the whole list comes back, and a
 * material with no service at all stays visible for every service. Once every
 * material carries its service, neither applies and the list is exactly the
 * items that service uses.
 */
export function materialsForService<T extends { serviceIds?: ServiceId[] }>(materials: T[], serviceId: ServiceId): T[] {
  const mappedToThis = materials.some((material) => material.serviceIds?.includes(serviceId));
  if (!mappedToThis) return materials;
  return materials.filter((material) => !material.serviceIds?.length || material.serviceIds.includes(serviceId));
}

/**
 * Calendar maths on a YYYY-MM-DD, done in UTC on a date that has no time in
 * it. Adding 24 hours to a Date would land on the wrong day across the
 * November DST change; shifting the calendar day cannot.
 */
export function addDays(dayKey: string, days: number) {
  const [year, month, day] = dayKey.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day));
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

/** 0 = Sunday. */
export function weekdayOf(dayKey: string) {
  const [year, month, day] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/** The crew work Monday to Saturday. */
export function isCrewWorkDay(dayKey: string) {
  return weekdayOf(dayKey) !== 0;
}

/**
 * The morning a list prepared now is for: tomorrow, unless tomorrow is Sunday,
 * in which case the next working morning is Monday. This is the client's rule
 * that no alert is needed the night before Sunday.
 */
export function nextLoadInDate(todayDayKey: string) {
  const tomorrow = addDays(todayDayKey, 1);
  return isCrewWorkDay(tomorrow) ? tomorrow : addDays(tomorrow, 1);
}

export function loadInProgress(items: Array<{ doneAt?: string }>) {
  const total = items.length;
  const done = items.filter((item) => item.doneAt).length;
  return { done, total, pct: total ? Math.round((done / total) * 100) : 0, complete: total > 0 && done === total };
}

/**
 * Who may see money. A different question from who may edit: finance reads
 * costs and values but changes nothing, and the crew must not see prices
 * anywhere. Gating prices on canManage quietly got the CFO wrong.
 */
export function canSeePrices(role: string) {
  return role === "admin" || role === "manager" || role === "cfo";
}

/**
 * Who may look at everything the tool holds. The client's answer on 13 October
 * was "Admin, Manager and Finance can see anything", which widened Finance from
 * the reports-only view they had been given in V22. Seeing is not the same as
 * administering: the Admin tab stays with admin, because that is where accounts
 * and configuration are changed rather than read.
 */
export function canSeeEverything(role: string) {
  return role === "admin" || role === "manager" || role === "cfo";
}

export function money(value: number) {
  return new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(value || 0);
}

export function normalizeMaterialUnit(value: string): MaterialUnit | null {
  const normalized = value.trim().toLowerCase();
  return ALLOWED_MATERIAL_UNITS.find((unit) => unit.toLowerCase() === normalized) ?? null;
}

export function remapProvisionalMaterialUnit(value: string): MaterialUnit {
  const normalized = value.trim().toLowerCase();
  if (/barrel|gallon|litre|liter|pail|jug|can|tank|drum|\bgal\b|\bltr?\b/.test(normalized)) return "Drum";
  if (/roll/.test(normalized)) return "Roll";
  if (/box|case/.test(normalized)) return "Box";
  if (/tube|sausage/.test(normalized)) return "Sausage";
  return "Unit";
}

/**
 * Everything counts in quarters.
 *
 * Only drums used to, so a roll of Tremdrain could be logged as 1 or 2 and
 * nothing between - and half a roll is an ordinary day's work. The crew asked
 * for quarters across the whole catalogue, which is also what makes "four
 * rolls of an eight-roll case" expressible as half a case.
 */
/**
 * Whether a vehicle is due attention.
 *
 * Two independent triggers, because the crew asked for both: the odometer
 * passing a set reading, and a date somebody picked for the next check.
 */
/**
 * Work that was assigned and has not happened.
 *
 * The push plumbing has been logging "load-in due" since September, but with
 * nobody subscribed nothing has ever actually been sent, so a missed load-in
 * surfaced to no one. This puts it where a manager already looks instead of
 * depending on a notification anybody has to opt into.
 */
export function overdueWork(
  state: Pick<AppState, "loadIns" | "loadInItems" | "maintenanceRequests" | "users">,
  today = todayKey(),
) {
  const loadIns = state.loadIns.filter((loadIn) => {
    if (loadIn.completedAt || loadIn.loadInDate >= today) return false;
    const items = state.loadInItems.filter((item) => item.loadInId === loadIn.id);
    return items.length > 0 && items.some((item) => !item.doneAt);
  });
  const maintenance = state.maintenanceRequests.filter(
    (request) => request.status === "open" && request.deadlineAt != null && request.deadlineAt.slice(0, 10) < today,
  );
  return { loadIns, maintenance, total: loadIns.length + maintenance.length };
}

export function vehicleServiceDue(truck: Truck, today = todayKey()): { due: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (truck.oilChangeDueKm != null && truck.km >= truck.oilChangeDueKm) {
    reasons.push(`Oil change due - ${truck.km.toLocaleString()} km, flagged at ${truck.oilChangeDueKm.toLocaleString()}`);
  }
  if (truck.nextServiceDate && truck.nextServiceDate <= today) {
    reasons.push(`Service was due ${truck.nextServiceDate}`);
  }
  return { due: reasons.length > 0, reasons };
}

export function stepForMaterialUnit(_unit: MaterialUnit): number {
  return 0.25;
}

export function applyCostChangeFlag(existing: Material | undefined, next: Material, now = new Date().toISOString()): Material {
  if (existing && next.cost !== existing.cost) {
    return { ...next, previousCost: existing.cost, priceChangedAt: now };
  }
  return { ...next, previousCost: existing?.previousCost, priceChangedAt: existing?.priceChangedAt };
}

export function priceChangeMaterials(materials: Material[]) {
  return materials.filter((material) => material.previousCost != null && material.cost !== material.previousCost);
}

/**
 * Whether a job is finished and put away.
 *
 * The Jobs tab already split Active from Past on the end date, which only
 * works for a job somebody remembered to date: 39 of the client's 43 jobs have
 * no end date at all, so the "Active jobs" list is really every job ever
 * opened, and so is every Job dropdown the crew use - including "a. Travel
 * Time" and "z. Crew Time Off", which are not jobs in the first place.
 *
 * Archiving is the client's word for it and `active` is the column that was
 * already there for it, unused. Archived is deliberately not deletion: the
 * daily logs, transactions and tool check-outs that point at a job still have
 * to resolve its name, so an archived job stays in state and only drops out of
 * the lists people pick from.
 */
export function jobIsArchived(site: Pick<Site, "active">) {
  return site.active === false;
}

/** The jobs worth putting in front of someone - every picker uses this. */
export function unarchivedJobs<T extends Pick<Site, "active">>(sites: T[]) {
  return sites.filter((site) => !jobIsArchived(site));
}

/**
 * The options for a Job dropdown that already has something chosen.
 *
 * A tool signed out to a job, or a half-filled log, can be pointing at a job
 * that was archived since. Dropping it from the options would leave the select
 * showing an empty box over a value that is still set, so the job that is
 * already chosen stays on the list - and only that one.
 */
export function jobChoices<T extends Pick<Site, "id" | "active">>(sites: T[], selectedId?: string) {
  return sites.filter((site) => !jobIsArchived(site) || site.id === selectedId);
}

/**
 * The vehicles still in the fleet, plus whatever is already selected.
 *
 * `active: false` is a vehicle that has gone - the 2011 F150 whose plate moved
 * to the new Maverick in November. Nothing filtered on it, so retiring a truck
 * changed nothing anyone could see and the F150 stayed in the Fleet list for
 * every role, next to the truck now carrying its plate. Its fuel receipts and
 * logs still name it, so it is removed from the lists, never from the data.
 */
export function onFleet<T extends Pick<Truck, "id" | "active">>(trucks: T[], keepId?: string) {
  return trucks.filter((truck) => truck.active !== false || truck.id === keepId);
}

/**
 * Whether this product is part of the warehouse count.
 *
 * `strictTracking: false` means nobody counts it on the shelf, so it has no
 * meaningful on-hand number. That matters more since the client's truck load-in
 * lists went in: 79 of those items are kit that lives on a vehicle - brooms,
 * a fire extinguisher, wrenches - with no warehouse stock behind them. Left in
 * the Inventory tab they all read "Out", which is not true and buries the
 * dozen products that genuinely need ordering.
 */
/**
 * The material lines that belong to a daily log.
 *
 * The client asked on 20 November to open a submitted log and see what was
 * entered, including the materials - she could see "some of the materials
 * under Recent Activity on the home screen, but not the rest".
 *
 * There is no foreign key to follow. The log row and its material lines are
 * written by the same click, so they agree on job, service and date, and the
 * line's timestamp is built from the date the person picked rather than the
 * moment they pressed submit (see combineDateWithNow) - which is why this can
 * compare calendar days at all, and why it still works on a log back-dated to
 * last week. Day, job and service together, because one crew can log two
 * services on one job on one day and the lines must not cross over.
 */
export function materialsUsedOnLog<T extends Pick<Transaction, "siteId" | "serviceId" | "ts">>(
  transactions: T[],
  log: Pick<DailyLog, "siteId" | "serviceId" | "date">,
) {
  return transactions.filter((tx) =>
    tx.siteId === log.siteId
    && tx.serviceId === log.serviceId
    && typeof tx.ts === "string"
    && tx.ts.slice(0, 10) === log.date);
}

/**
 * Moving a daily log to a different job, and taking its materials with it.
 *
 * Tara, 4 December 2026: "I just filled out a log but didn't realize until
 * after i clicked save that I had selected the wrong job. As it sits right now
 * the edit log feature lets me edit everything except the job name and we
 * can't delete daily logs because product inventory is affected."
 *
 * The job was held fixed for a real reason - the material lines have no
 * foreign key to the log, they are found by job, service and date - but the
 * answer to that is to move the lines too, not to leave her with a log on the
 * wrong job and no way out. The quantities never change: a line's job is who
 * the material was used FOR, so re-pointing it moves the cost to the right
 * customer and moves no stock.
 *
 * Two shapes of day cannot be moved safely, and both are refused rather than
 * guessed at, because the CFO reconciles job costs from these lines:
 *
 *  - another log already sits on the job, service and day being LEFT. The
 *    lines match both logs equally and there is no way to tell which log's
 *    work they were; taking them would rob the log left behind.
 *  - a log already sits on the job, service and day being moved TO. The two
 *    logs would then share one pool of lines, and each would report the
 *    other's materials as its own.
 *
 * Only ever called for a job that differs from the log's own - a move to the
 * same job is not a move.
 */
export type DailyLogJobMove =
  | { ok: true; lines: Transaction[] }
  | { ok: false; reason: "shared-day" | "destination-taken" };

export function planDailyLogJobMove(
  state: Pick<AppState, "dailyLogs" | "transactions">,
  log: Pick<DailyLog, "id" | "siteId" | "serviceId" | "date">,
  newSiteId: string,
): DailyLogJobMove {
  const sameDay = (siteId: string) => state.dailyLogs.filter((item) =>
    item.id !== log.id
    && item.siteId === siteId
    && item.serviceId === log.serviceId
    && item.date === log.date);

  if (sameDay(newSiteId).length) return { ok: false, reason: "destination-taken" };

  const lines = materialsUsedOnLog(state.transactions, log);
  // With no lines there is nothing to divide, so a second log on the day the
  // log is leaving cannot be robbed of anything.
  if (lines.length && sameDay(log.siteId).length) return { ok: false, reason: "shared-day" };

  return { ok: true, lines };
}

/**
 * Why a job move was refused, in words a foreman can act on.
 *
 * Lives next to the rule rather than in the form so that the sentence the Save
 * button is disabled with and the sentence shown if the state moved underneath
 * it cannot drift apart. `jobName` is the job the clash is on - the
 * destination for "destination-taken", the log's current job for "shared-day".
 */
export function dailyLogJobMoveRefusal(
  reason: "shared-day" | "destination-taken",
  serviceLabel: string,
  jobName: string,
  dateLabel: string,
): string {
  if (reason === "destination-taken") {
    return `${jobName} already has a ${serviceLabel} log for ${dateLabel}. Two logs on one job, service and day share a single set of material lines, so each would report the other's materials. Sort that log out first.`;
  }
  return `Another ${serviceLabel} log sits on ${jobName} for ${dateLabel}, and the material lines on this log match both of them. There is no way to tell which log's work they were, so they cannot be moved. Remove the duplicate log first.`;
}

/**
 * The products still worth putting in front of someone.
 *
 * Third time this flag has been read but not honoured: jobs had it, the fleet
 * had it, and now the catalogue. `active` was already on the row and already
 * parsed by `materialFromRow`, and exactly one picker looked at it - so a
 * retired product stayed on the Inventory tab with its quantity still
 * counting. That surfaced on 21 November, when the client confirmed that
 * "TREMPROOF 260 5 gallon pail" and "TremProof TP 260 55 Gallon Drum" are one
 * lot of stock entered twice: retiring the duplicate would have changed
 * nothing on the screen she was reading it off.
 *
 * Only an explicit false retires a product, so the rows that predate the
 * column stay in the catalogue.
 */
export function stockedMaterials<T extends Pick<Material, "active">>(materials: T[]) {
  return materials.filter((material) => material.active !== false);
}

/**
 * The tools still owned. Fourth list to need this: `ToolItem.active` has been
 * on the row all along and nothing read it, so a tool sold or written off
 * stayed on the list people check out from.
 */
export function inServiceTools<T extends Pick<ToolItem, "active">>(tools: T[]) {
  return tools.filter((tool) => tool.active !== false);
}

/** The retired half of any of these lists - what an Archived tab shows. */
export function retiredOnly<T extends { active?: boolean }>(rows: T[]) {
  return rows.filter((row) => row.active === false);
}

export function countedInWarehouse(material: Pick<Material, "strictTracking">) {
  return material.strictTracking !== false;
}

export function stockStatus(material: Pick<Material, "qty" | "reorderPoint">) {
  if (material.qty <= 0) return { key: "bad" as const, label: "Out" };
  if (material.qty < material.reorderPoint) return { key: "bad" as const, label: "Reorder" };
  if (material.qty <= material.reorderPoint * 1.15) return { key: "warn" as const, label: "Low" };
  return { key: "good" as const, label: "OK" };
}

export function signedQuantity(type: TxType, qty: number) {
  if (["use", "deliver", "loss"].includes(type)) return -Math.abs(qty);
  if (["receive", "return"].includes(type)) return Math.abs(qty);
  if (type === "adjust") return qty;
  return qty;
}

export function setExactCountDelta(currentQty: number, targetQty: number) {
  return targetQty - currentQty;
}

export function applyTransactions(materials: Material[], txs: Pick<Transaction, "materialId" | "qty" | "type">[]) {
  return materials.map((material) => {
    const delta = txs
      .filter((tx) => tx.materialId === material.id)
      .reduce((sum, tx) => sum + signedQuantity(tx.type, tx.qty), 0);
    return delta === 0 ? material : { ...material, qty: Math.max(0, roundStep(material.qty + delta, material.step)) };
  });
}

export function roundStep(value: number, step: number) {
  return Math.round(value / step) * step;
}

export function roundUpStep(value: number, step: number) {
  return Math.ceil(value / step) * step;
}

export function reorderLine(material: Material) {
  // Usage is counted in quarters, but purchasing is not: nobody orders a
  // quarter of a roll from Tremco. Suggested order quantities round up to a
  // whole unit even though a job can draw down a fraction of one.
  const rawNeed = Math.max(1, material.reorderPoint - material.qty + material.reorderPoint * 0.2);
  const suggestedQty = roundUpStep(Math.max(rawNeed, 0), 1);
  const pallets = material.unitsPerPallet ? Math.ceil(suggestedQty / material.unitsPerPallet) : 0;
  return {
    materialId: material.id,
    suggestedQty,
    pallets,
    lineCost: suggestedQty * material.cost,
  };
}

export function reorderEstimate(materials: Material[], freight = 175) {
  const lines = materials.filter((material) => countedInWarehouse(material) && stockStatus(material).key !== "good").map(reorderLine);
  const subtotal = lines.reduce((sum, line) => sum + line.lineCost, 0);
  const gst = subtotal * 0.05;
  return { lines, subtotal, gst, freight, total: subtotal + gst + freight };
}

function zonedParts(date = new Date(), timeZone = VANCOUVER_TZ) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

export function todayKey(date = new Date(), timeZone = VANCOUVER_TZ) {
  const p = zonedParts(date, timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

/**
 * Dates the crew read, month/day/year.
 *
 * A plain "2026-09-28" is a calendar date with no instant in it, so it is
 * split by hand: `new Date("2026-09-28")` is UTC midnight, which renders as
 * the 27th anywhere west of Greenwich - the same class of bug as the truck
 * log that filed itself against tomorrow. Real timestamps are formatted in
 * Vancouver time, like every other period in this app.
 */
export function formatDate(value: string | Date | null | undefined) {
  if (!value) return "";
  if (typeof value === "string") {
    const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (plain) return `${plain[2]}/${plain[3]}/${plain[1]}`;
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const p = zonedParts(date, VANCOUVER_TZ);
  return `${p.month}/${p.day}/${p.year}`;
}

/**
 * Date and clock time, Vancouver, for the things the office needs timed -
 * chiefly when a delivery was booked in. Same instant rules as formatDate.
 */
export function formatDateTime(value: string | Date | null | undefined) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: VANCOUVER_TZ, hour: "numeric", minute: "2-digit", hour12: true,
  }).format(date);
  return `${formatDate(date)} ${time}`;
}

export function monthKey(date = new Date(), timeZone = VANCOUVER_TZ) {
  const p = zonedParts(date, timeZone);
  return `${p.year}-M${p.month}`;
}

export function weekKey(date = new Date(), timeZone = VANCOUVER_TZ) {
  const p = zonedParts(date, timeZone);
  const noon = new Date(`${p.year}-${p.month}-${p.day}T12:00:00Z`);
  const day = (noon.getUTCDay() + 6) % 7;
  const monday = new Date(noon.getTime() - day * DAY_MS);
  return todayKey(monday, "UTC");
}

export function periodKey(freq: TaskFrequency, date = new Date()) {
  if (freq === "weekly") return weekKey(date);
  if (freq === "monthly") return monthKey(date);
  return todayKey(date);
}

export function isTaskDone(completions: TaskCompletion[], userId: string, task: TruckTask, date = new Date()) {
  return completions.some((completion) => {
    return completion.userId === userId && completion.taskId === task.id && completion.periodKey === periodKey(task.freq, date);
  });
}

export function dailyProgress(tasks: TruckTask[], completions: TaskCompletion[], userId: string, date = new Date()) {
  const daily = tasks.filter((task) => task.freq === "daily" && task.requiredForDailyPoints !== false);
  const done = daily.filter((task) => isTaskDone(completions, userId, task, date)).length;
  return { done, total: daily.length, pct: daily.length ? Math.round((done / daily.length) * 100) : 0 };
}

export function evaluateDailyPoints(
  state: Pick<AppState, "truckTasks" | "taskCompletions" | "pointsEvents" | "streaks">,
  userId: string,
  date = new Date(),
) {
  const ref = todayKey(date);
  const eventRef = canonicalWarehouseRef(userId, ref);
  const acceptedRefs = legacyOrCanonicalRefs(userId, ref);
  const progress = dailyProgress(state.truckTasks, state.taskCompletions, userId, date);
  const alreadyAwarded = state.pointsEvents.some((event) => event.userId === userId && event.type === "daily_100" && acceptedRefs.includes(event.ref));
  const alreadyReversed = state.pointsEvents.some(
    (event) => event.userId === userId && event.type === "daily_100_reversal" && acceptedRefs.includes(event.ref),
  );
  let streak = state.streaks.find((row) => row.userId === userId) ?? { userId, count: 0, last: null, awardedOn: null };
  const events: PointsEvent[] = [];

  if (progress.pct === 100 && !alreadyAwarded) {
    const yesterday = todayKey(new Date(date.getTime() - DAY_MS));
    const count = streak.last === yesterday ? streak.count + 1 : streak.last === ref ? streak.count : 1;
    streak = { userId, count, last: ref, awardedOn: count % 5 === 0 ? ref : streak.awardedOn };
    events.push({ id: id("pe"), userId, type: "daily_100", points: DAILY_100_POINTS, reason: "100% daily truck tasks", ref: eventRef, ts: date.toISOString() });
    if (count % 5 === 0) {
      events.push({ id: id("pe"), userId, type: "streak_bonus", points: STREAK_BONUS_POINTS, reason: `${count}-day streak`, ref: eventRef, ts: date.toISOString() });
    }
  }

  if (progress.pct < 100 && alreadyAwarded && !alreadyReversed) {
    const bonusToday = state.pointsEvents.some((event) => event.userId === userId && event.type === "streak_bonus" && acceptedRefs.includes(event.ref));
    events.push({ id: id("pe"), userId, type: "daily_100_reversal", points: -DAILY_100_POINTS, reason: "Daily task completion removed", ref: eventRef, ts: date.toISOString() });
    if (bonusToday) {
      events.push({ id: id("pe"), userId, type: "manual_adjust", points: -STREAK_BONUS_POINTS, reason: "Reversed streak bonus", ref: eventRef, ts: date.toISOString() });
    }
    streak = { userId, count: Math.max(0, streak.count - 1), last: streak.last === ref ? null : streak.last, awardedOn: streak.awardedOn === ref ? null : streak.awardedOn };
  }

  return { events, streak };
}

/**
 * What a row without a product should say.
 *
 * The CFO's October report had eleven September lines carrying a date, a job
 * and a crew member, and nothing else - because a row with no product printed
 * an empty Material, an empty Unit and a value of zero. Those were real
 * entries somebody had cleared off the review list; the row is kept on purpose
 * so the crew's wording survives, and the export was throwing that wording
 * away. A blank line reads as a hole in the data. The crew's own words plus
 * the reason read as what actually happened.
 */
export function transactionReportLabel(tx: Transaction, materialName?: string) {
  if (materialName) return { item: materialName, status: "Recorded" };
  const wording = tx.rawItemText?.trim();
  const status = tx.reviewDismissedAt
    ? "Cleared as not a material"
    : tx.needsReview
      ? "Awaiting review"
      : "No product on the record";
  return { item: wording ? `${wording} (as written on the log)` : "No product named on the daily log", status };
}

export function monthlyInventoryLogCsv(state: Pick<AppState, "transactions" | "materials" | "sites" | "services" | "users">, month: string) {
  const normalizedMonth = month.replace("-M", "-");
  const usageTypes: TxType[] = ["use", "deliver", "loss", "return"];
  const head = ["Date", "Material", "Quantity", "Unit", "Action", "Job/Site", "Service", "Crew Member", "Unit Cost", "Value", "Status"];
  const rows = state.transactions
    .filter((tx) => usageTypes.includes(tx.type) && tx.ts.slice(0, 7) === normalizedMonth)
    .sort((a, b) => a.ts.localeCompare(b.ts))
    .map((tx) => {
      const material = state.materials.find((item) => item.id === tx.materialId);
      const unitCost = material?.cost ?? 0;
      const { item, status } = transactionReportLabel(tx, material?.name);
      return [
        tx.ts.slice(0, 10),
        item,
        material ? tx.qty : (tx.rawQtyText ?? ""),
        material?.unit ?? tx.rawUnitText ?? "",
        tx.type,
        state.sites.find((site) => site.id === tx.siteId)?.name ?? "No site",
        state.services.find((service) => service.id === tx.serviceId)?.name ?? "Service",
        state.users.find((user) => user.id === tx.userId)?.name ?? "Unassigned",
        unitCost.toFixed(2),
        (tx.qty * unitCost).toFixed(2),
        status,
      ];
    });
  return [head, ...rows].map((row) => row.map(csvCell).join(",")).join("\n");
}

function csvCell(value: unknown) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

export function queueCommand(queue: OfflineCommand[], command: OfflineCommand) {
  return [...queue.filter((item) => item.id !== command.id), command];
}

export function serviceRequired(siteId?: string, serviceId?: ServiceId) {
  return Boolean(siteId && serviceId);
}

export function batteryState(lastCharged?: string | null) {
  if (!lastCharged) return { key: "bad" as const, label: "never charged" };
  const days = (Date.now() - new Date(lastCharged).getTime()) / DAY_MS;
  if (days >= 2) return { key: "bad" as const, label: "charge due" };
  if (days >= 1) return { key: "warn" as const, label: "charge soon" };
  return { key: "good" as const, label: "charged" };
}

const KM_TASK_PHRASES = ["record odometer", "record ending km", "record km"];

export function isKmEntryTask(task: Pick<TruckTask, "freq" | "serviceId" | "text">) {
  return task.freq === "daily" && task.serviceId === "veh" && KM_TASK_PHRASES.some((needle) => task.text.toLowerCase().includes(needle));
}

export function vehicleTaskIdsForTruckLog(tasks: TruckTask[], log: Pick<TruckLog, "oilChecked" | "fuelTopped">) {
  const wanted = [...KM_TASK_PHRASES];
  if (log.fuelTopped) wanted.push("gas tank", "fuel");
  return tasks
    .filter((task) => task.freq === "daily" && task.serviceId === "veh")
    .filter((task) => wanted.some((needle) => task.text.toLowerCase().includes(needle)))
    .map((task) => task.id);
}

export function combineDateWithNow(dateStr?: string, now = new Date()) {
  if (!dateStr) return now.toISOString();
  const [year, month, day] = dateStr.split("-").map(Number);
  if (!year || !month || !day) return now.toISOString();
  const pad = (value: number, len = 2) => String(value).padStart(len, "0");
  // Build the ISO string directly instead of round-tripping through a local
  // Date object: constructing with local y/m/d/h/m/s and then calling
  // toISOString() re-interprets those fields in the caller's timezone,
  // which can silently shift the calendar date across a UTC day boundary
  // (e.g. UTC+9 pushes a late-day local time into the next UTC day). The
  // chosen date is meant to be stored exactly as picked, with the current
  // wall-clock time along for the ride - not converted between zones.
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}.${pad(now.getMilliseconds(), 3)}Z`;
}

export function applyTruckLog(
  state: Pick<AppState, "trucks" | "truckLogs" | "truckTasks" | "taskCompletions" | "pointsEvents" | "streaks">,
  log: TruckLog,
) {
  const autoTaskIds = vehicleTaskIdsForTruckLog(state.truckTasks, log);
  const pk = periodKey("daily", new Date(log.ts));
  const existingKeys = new Set(state.taskCompletions.map((completion) => `${completion.userId}:${completion.taskId}:${completion.periodKey}`));
  const completions = [
    ...state.taskCompletions,
    ...autoTaskIds
      .filter((taskId) => !existingKeys.has(`${log.driverId}:${taskId}:${pk}`))
      .map((taskId) => ({ id: id("tc"), userId: log.driverId, taskId, periodKey: pk, completedAt: log.ts })),
  ];
  const evaluated = evaluateDailyPoints({ ...state, taskCompletions: completions }, log.driverId, new Date(log.ts));
  return {
    trucks: state.trucks.map((truck: Truck) =>
      truck.id === log.truckId
        ? { ...truck, km: Math.max(truck.km, log.km), lastOil: log.oilChecked ? Math.max(truck.lastOil, log.km) : truck.lastOil }
        : truck,
    ),
    truckLogs: [log, ...state.truckLogs],
    taskCompletions: completions,
    pointsEvents: [...state.pointsEvents, ...evaluated.events],
    streaks: state.streaks.some((row) => row.userId === evaluated.streak.userId)
      ? state.streaks.map((row) => (row.userId === evaluated.streak.userId ? evaluated.streak : row))
      : [...state.streaks, evaluated.streak],
    autoTaskIds,
    pointsEventsCreated: evaluated.events,
  };
}

const MAINTENANCE_RESOLVER_ORG_ROLES = new Set(["Crew Lead", "CEO / Owner", "CEO"]);

export function canResolveMaintenanceRequests(user: Pick<User, "orgRole">) {
  return Boolean(user.orgRole && MAINTENANCE_RESOLVER_ORG_ROLES.has(user.orgRole));
}

export function submitMaintenanceRequest(
  state: AppState,
  userId: string,
  targetType: MaintenanceTargetType,
  targetId: string,
  targetLabel: string,
  description: string,
  deadlineAt?: string,
  now = new Date().toISOString(),
): AppState {
  if (!description.trim() || !targetId) return state;
  const request: MaintenanceRequest = {
    id: `maint-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    targetType,
    targetId,
    targetLabel,
    description: description.trim(),
    requestedBy: userId,
    requestedAt: now,
    status: "open",
    deadlineAt: deadlineAt || undefined,
  };
  return { ...state, maintenanceRequests: [request, ...state.maintenanceRequests] };
}

export function respondToMaintenanceRequest(
  state: AppState,
  responderId: string,
  requestId: string,
  responseNote: string,
  now = new Date().toISOString(),
): AppState {
  const responder = state.users.find((item) => item.id === responderId);
  if (!responder || !canResolveMaintenanceRequests(responder)) return state;
  return {
    ...state,
    maintenanceRequests: state.maintenanceRequests.map((item) =>
      item.id === requestId
        ? { ...item, status: "resolved" as const, respondedBy: responderId, respondedAt: now, responseNote: responseNote.trim() || undefined }
        : item,
    ),
  };
}

export function resolveNeedsReviewTransaction(
  state: AppState,
  transactionId: string,
  materialId: string,
  qty: number,
  unit?: MaterialUnit,
  companion?: Transaction,
): AppState {
  const tx = state.transactions.find((item) => item.id === transactionId);
  const material = state.materials.find((item) => item.id === materialId);
  if (!tx || !tx.needsReview || !material || qty <= 0) return state;
  const resolved: Transaction = { ...tx, materialId, qty, needsReview: false, rawUnitText: unit ?? tx.rawUnitText };
  const written = companion ? [resolved, companion] : [resolved];
  const transactions = companion
    ? [companion, ...state.transactions.map((item) => (item.id === transactionId ? resolved : item))]
    : state.transactions.map((item) => (item.id === transactionId ? resolved : item));
  // Historical lines are a record, not a movement: the database trigger skips
  // them too, and the screen has to agree or the two drift apart until reload.
  const materials = tx.skipStock ? state.materials : applyTransactions(state.materials, written);
  return { ...state, transactions, materials };
}

/**
 * The second half of a pair, recorded at the same moment as the first.
 *
 * It is already resolved - the operator named the pins, and the shot that went
 * with them is not a separate question - so it carries a material and a
 * quantity and no review flag. skipStock rides along from the line it came
 * from, which is what keeps a back-dated pairing out of the stock count.
 */
export function buildCompanionTransaction(tx: Transaction, companionId: string, qty: number): Transaction {
  return {
    ...tx,
    id: crypto.randomUUID(),
    materialId: companionId,
    qty,
    needsReview: false,
    rawUnitText: undefined,
    reviewDismissedAt: undefined,
    note: tx.rawItemText ? `Used with ${tx.rawItemText.trim()}` : tx.note,
  };
}

/**
 * Products the crew fire together, so logging one means the other went too.
 *
 * A pin is driven with a shot; the crew write "shot and pins" and mean both.
 * Resolving the pins alone has already left the shot unrecorded twice. Named
 * in full rather than matched on a pattern - "Ucan" also appears on products
 * that have nothing to do with shot, and a wrong guess here moves real stock.
 */
const COMPANION_MATERIALS: Array<{ material: string; companion: string }> = [
  { material: 'Ucan pin and washer 25 mm 1-1/2" ( 100 p box)', companion: "UCAN Shot for pins and washers" },
  { material: 'Ucan pin and washer 25 mm 2" ( 100 p box)', companion: "UCAN Shot for pins and washers" },
];

/**
 * The product that is used alongside this one, if the warehouse carries it.
 * Returns nothing when the pairing is unknown or the companion is not in the
 * catalogue, so the review screen simply does not offer it.
 */
export function companionMaterial(state: AppState, materialId: string): Material | undefined {
  const material = state.materials.find((item) => item.id === materialId);
  if (!material) return undefined;
  const pair = COMPANION_MATERIALS.find((entry) => entry.material === material.name);
  if (!pair) return undefined;
  return state.materials.find((item) => item.name === pair.companion);
}

/** One product pulled out of a log line that named several. */
export interface ReviewSplitPiece {
  rawItemText: string;
  rawQtyText?: string;
}

/**
 * A crew member writes the day's materials as one line, and often that line
 * names more than one product: "42 360 38 950" is 42 pails of Vulkem 360 and
 * 38 of Vulkem 950. Resolve takes a single material, so whoever cleared the
 * row had to pick one and let the rest go. Eight rows went through that way
 * before anyone noticed, including $9,717 of Vulkem 950 at Bear Mountain.
 *
 * Splitting first gives each product its own review row, carrying the date,
 * job, crew member and the back-dated flag across unchanged, so each one then
 * resolves through the path that already gets stock right. The crew's original
 * wording is not edited away - it stays on the daily log, and each new row
 * keeps it in its note.
 */
export function splitReviewPieces(tx: Transaction, pieces: ReviewSplitPiece[]): Transaction[] {
  const original = tx.rawItemText?.trim();
  return pieces.map((piece) => ({
    ...tx,
    id: crypto.randomUUID(),
    materialId: undefined,
    qty: 0,
    needsReview: true,
    rawItemText: piece.rawItemText.trim(),
    rawQtyText: piece.rawQtyText?.trim() || undefined,
    rawUnitText: undefined,
    reviewDismissedAt: undefined,
    note: original ? `Split from the log line: ${original}` : tx.note,
  }));
}

/**
 * Narrow the row that was split down to its first product and file the rest
 * beside it. The siblings are written to the database before this runs, so a
 * half-finished split leaves the full original line on screen rather than
 * dropping the products it was about to separate.
 */
export function applyReviewSplit(
  state: AppState,
  transactionId: string,
  first: ReviewSplitPiece,
  siblings: Transaction[],
): AppState {
  const tx = state.transactions.find((item) => item.id === transactionId);
  if (!tx || !tx.needsReview || !siblings.length) return state;
  const original = tx.rawItemText?.trim();
  const narrowed: Transaction = {
    ...tx,
    rawItemText: first.rawItemText.trim(),
    rawQtyText: first.rawQtyText?.trim() || undefined,
    note: original ? `Split from the log line: ${original}` : tx.note,
  };
  return {
    ...state,
    transactions: [
      ...siblings,
      ...state.transactions.map((item) => (item.id === transactionId ? narrowed : item)),
    ],
  };
}

/**
 * Where one log line reads as several products, guess the boundaries.
 *
 * Only the separators the crew actually use: commas, "and", "&", "+" and the
 * slash in "screws/washers". The guess is a starting point the operator edits
 * - nothing is split without them confirming the pieces.
 */
export function suggestReviewSplit(rawItemText: string, rawQtyText?: string): ReviewSplitPiece[] {
  // The slash in "screws/washers" separates two products; the one in "1/3
  // barrel to260" is a fraction, and splitting there turns a third of a
  // barrel into a product called "3 barrel to260". A fraction is a slash
  // with digits on both sides, so hide those before splitting and put them
  // back after. Done with a placeholder rather than a lookbehind, which
  // older iPhones do not have.
  const FRACTION = "\u0000";
  const parts = rawItemText
    // A trailing aside is a note about the line, not another product. The
    // import wrote several of them, and "(looks like measurements, not a
    // product)" has a comma in it that would otherwise split.
    .replace(/\s*\([^()]*\)\s*$/, "")
    .replace(/(\d)\/(\d)/g, `$1${FRACTION}$2`)
    .split(/\s*(?:,|\band\b|&|\+|\/)\s*/i)
    .map((part) => part.split(FRACTION).join("/").replace(/^[\s.;-]+|[\s.;-]+$/g, ""))
    .filter(Boolean);
  if (parts.length < 2) return [];
  // "6 pieces of term bar" -> qty 6. A leading count is the one piece of this
  // the crew write consistently; anything else is left for the operator.
  const pieces = parts.map((part) => {
    const lead = /^(\d+(?:\.\d+)?)\s+(.*)$/.exec(part);
    return lead && lead[2] ? { rawItemText: lead[2], rawQtyText: lead[1] } : { rawItemText: part };
  });
  // The row's own quantity belongs to whatever it is named first - "pins, 450
  // shot" with a raw quantity of 400 means 400 pins.
  if (rawQtyText && !pieces[0].rawQtyText) pieces[0] = { ...pieces[0], rawQtyText };
  return pieces;
}

const DAILY_LOG_ENTRY_POINTS = 5;

export function creditOrPool(state: AppState, userId: string, points: number, reason: string, ref: string, now = new Date().toISOString()): AppState {
  const recipient = state.users.find((item) => item.id === userId);
  if (recipient?.status === "Inactive") {
    return { ...state, crewPoolPoints: state.crewPoolPoints + points };
  }
  const event: PointsEvent = { id: id("pe"), userId, type: "daily_log_entry", points, reason, ref, ts: now };
  return { ...state, pointsEvents: [event, ...state.pointsEvents] };
}

/**
 * Take a daily log back out, points included.
 *
 * The client asked on 20 November to delete a log "if they are duplicates or
 * contain incorrect information". A duplicate is the case that matters: there
 * is a known one in production (David's 2 November entry, filed twice), and
 * submitting a log awards 5 points, so deleting the row on its own leaves the
 * crew paid twice for one day's work and a points event pointing at a log that
 * no longer exists.
 *
 * The award is reversed rather than erased, because the CFO reconciles off
 * this ledger and a line vanishing from it is worse than a line that says what
 * happened. Guarded on its own ref so a retried delete cannot charge twice.
 *
 * If no award is found the points went to the crew pool instead - which is
 * what `creditOrPool` does when the person had already left - so they come
 * back out of the pool.
 */
export function removeDailyLogEntry(state: AppState, logId: string, now = new Date().toISOString()): AppState {
  const log = state.dailyLogs.find((item) => item.id === logId);
  if (!log) return state;
  const dailyLogs = state.dailyLogs.filter((item) => item.id !== logId);
  const reversalRef = `dailylog-removed:${logId}`;
  if (state.pointsEvents.some((event) => event.ref === reversalRef)) return { ...state, dailyLogs };

  const award = state.pointsEvents.find((event) => event.ref === `dailylog:${logId}`);
  if (!award) {
    return { ...state, dailyLogs, crewPoolPoints: Math.max(0, state.crewPoolPoints - DAILY_LOG_ENTRY_POINTS) };
  }
  const reversal: PointsEvent = {
    id: id("pe"),
    userId: award.userId,
    type: "manual_adjust",
    points: -award.points,
    reason: "Daily log deleted",
    ref: reversalRef,
    ts: now,
  };
  return { ...state, dailyLogs, pointsEvents: [reversal, ...state.pointsEvents] };
}

export function submitDailyLog(
  state: AppState,
  submittedByUserId: string,
  input: Omit<DailyLog, "id" | "createdAt">,
  now = new Date().toISOString(),
  logId = id("dlog"),
): AppState {
  if (!input.workCompleted.trim() || !input.toDoNextTime.trim() || !input.siteId || !input.completedByUserId) return state;
  const log: DailyLog = { ...input, id: logId, createdAt: now };
  const withLog = { ...state, dailyLogs: [log, ...state.dailyLogs] };
  return creditOrPool(withLog, input.completedByUserId, DAILY_LOG_ENTRY_POINTS, "Daily log entry submitted", `dailylog:${log.id}`, now);
}
