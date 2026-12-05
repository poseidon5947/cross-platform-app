import React, { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { themes, applyTheme, loadTheme, saveTheme } from "./themes";
import type { Theme } from "./themes";
import { defaultUIStyle, applyUIStyle, loadUIStyle, saveUIStyle } from "./uiStyle";
import type { UIStyle } from "./uiStyle";
import { ThemeEditor } from "./components/ThemeEditor";
import { UIStyleEditor } from "./components/UIStyleEditor";
import { GraphModal } from "./components/GraphModal";
import { LoadInChecklist, LoadInTab } from "./components/LoadIn";
import type { GraphType } from "./components/GraphModal";
import type { NewLoadIn } from "./components/LoadIn";
import { SuiteSwitcher } from "./components/SuiteSwitcher";
import { ThemeControl, useThemePreference } from "./components/ThemeControl";
import { ToastHost, useToast } from "./components/Toast";
import { IntroVideo } from "./components/IntroVideo";
import { categoryLabels, createSeedState } from "./data/seed";
import { validateMaterialsCsv } from "./data/csvImport";
import { applyQueuedCommands, drainOfflineQueue } from "./data/offline";
import {
  addToCrewPool,
  deleteTask,
  deleteCompletion,
  insertDailyLog,
  insertMaintenanceRequest,
  insertTransactions,
  updateResolvedTransaction,
  insertReviewRows,
  updateReviewRawText,
  uploadDailyLogMedia,
  insertLoadIn,
  uploadLoadInFile,
  setLoadInItemDone,
  setTruckInventory as setTruckInventoryRemote,
  setRecordActive,
  deleteRecord,
  deleteTruckFile,
  updateDailyLog,
  moveDailyLogToJob,
  markLoadInComplete,
  reassignLoadIn,
  deleteLoadInItem,
  renameLoadInItem,
  dismissTransactionReview,
  invokeMaterialsImport,
  invokeQuickBooksConnect,
  invokeQuickBooksSync,
  loadProfile,
  loadRemoteState,
  persistPoints,
  replayCommand,
  respondMaintenanceRequest,
  editMaintenanceRequest,
  saveTruckLog as saveRemoteTruckLog,
  signOut,
  upsertCompletion,
  updateTool,
  upsertMaterial,
  upsertSite,
  upsertTask,
  upsertTruck,
} from "./data/repo";
import {
  applyTransactions,
  applyTruckLog,
  applyCostChangeFlag,
  batteryState,
  canResolveMaintenanceRequests,
  combineDateWithNow,
  dailyProgress,
  evaluateDailyPoints,
  id,
  isTaskDone,
  money,
  monthlyInventoryLogCsv,
  normalizeMaterialUnit,
  periodKey,
  reorderEstimate,
  remapProvisionalMaterialUnit,
  overdueWork,
  resolveNeedsReviewTransaction,
  applyReviewSplit,
  type ReviewSplitPiece,
  buildCompanionTransaction,
  companionMaterial,
  splitReviewPieces,
  respondToMaintenanceRequest,
  serviceRequired,
  setExactCountDelta,
  stockStatus,
  submitDailyLog as submitDailyLogDomain,
  submitMaintenanceRequest,
  todayKey,
  ALLOWED_MATERIAL_UNITS,
  priceChangeMaterials,
  stepForMaterialUnit,
  addDays,
  canSeeEverything,
  canSeePrices,
  formatDate,
  loginEmailFor,
  unarchivedJobs,
} from "./domain/business";
import { mediaUploadSummary, uploadAllMedia, type MediaUploadProgress } from "./domain/mediaUpload";
import { drainPendingMedia, indexedDbPendingMediaStore, memoryPendingMediaStore, pendingMediaNotice, pendingMediaSupported, savePendingMedia } from "./data/pendingMedia";
import { passwordProblem } from "./domain/password";
import { dailyLogJobMoveRefusal, planDailyLogJobMove, removeDailyLogEntry } from "./domain/business";
import { isSupabaseConfigured, supabase } from "./integrations/supabase";
import type { AppState, Category, DailyLog, ProjectLoadIn, ProjectLoadInItem, MaintenanceRequest, MaintenanceTargetType, Material, MaterialUnit, PointsEvent, Role, ServiceId, Site, TaskFrequency, ToolCondition, ToolItem, Transaction, Truck, TruckLog, TruckTask, TxType, User, OfflineCommand, TruckFile } from "./types";

const STORAGE_KEY = "warehouse-wizard-state-v4";
const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === "true" || !isSupabaseConfigured();
const LazyOperationsTabs = React.lazy(() => import("./tabs/OperationsTabBoundary"));
const LazyPeopleTab = React.lazy(() => import("./tabs/PeopleTabBoundary"));
const LazyAdminTab = React.lazy(() => import("./tabs/AdminTabBoundary"));
const LazyCfoTab = React.lazy(() => import("./tabs/CfoTabBoundary"));
const LazyJobsTab = React.lazy(() => import("./tabs/JobsTabBoundary"));

const tabTitles = {
  home: ["Today", "Trucks, tools and stock at a glance"],
  inventory: ["Warehouse inventory", "Live counts, locked units and reorder thresholds"],
  tremco: ["Tremco", "Highest-value tracked items, billed back to projects"],
  loadin: ["Project Load-In", "Tomorrow's list, loaded 6-7am"],
  log: ["Daily inventory log", "Fast crew flow with offline sync"],
  tools: ["Tools & equipment", "Check in/out, damage and battery charge"],
  trucks: ["Trucks", "Fleet, on-board inventory, maintenance and gas-station checks"],
  tasks: ["Tasks", "Truck, warehouse and job-site checklists"],
  crew: ["Crew & points", "100% daily tasks earns points"],
  jobs: ["Jobs", "Active jobs, contacts, and site documents"],
  admin: ["Admin", "Crew, imports, and integrations"],
  cfo: ["Reports", "Inventory, Tremco, and Daily Log \u2014 view and export"],
} as const;

export type Tab = keyof typeof tabTitles;

function loadDemoState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return sanitizeStoredState(raw ? JSON.parse(raw) : createSeedState());
  } catch {
    return createSeedState();
  }
}

/**
 * Tabs the crew do not see yet. Tools has no real list in it, and Inventory is
 * being reworked, so for launch the crew get the daily log and their tasks.
 * Short-term by intent - empty this array to give both back.
 */
const CREW_HIDDEN_TABS: Tab[] = ["tools", "inventory"];

function sanitizeStoredState(state: AppState): AppState {
  return {
    ...state,
    materials: state.materials.map((material) => {
      const unit = normalizeMaterialUnit(String(material.unit)) ?? remapProvisionalMaterialUnit(`${material.unit} ${material.name}`);
      return { ...material, unit, step: stepForMaterialUnit(unit), strictTracking: material.strictTracking ?? true };
    }),
    dailyLogs: state.dailyLogs ?? [],
    crewPoolPoints: state.crewPoolPoints ?? 0,
  };
}

function persistDemo(state: AppState) {
  if (DEMO_MODE) localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

/**
 * Work logged with no signal lives in state.offlineQueue until it can be sent.
 * Nothing used to write it down: loadRemoteState returns `offlineQueue: []`, so a
 * reload - or simply a background refetch replacing state - dropped whatever was
 * waiting, while the toast had promised "it will sync when connection returns".
 * On a phone in a basement that is the normal case, not an edge one.
 *
 * The queue is per-device and never read back by anyone else, so localStorage is
 * the right home for it. Every access is guarded: storage throws in a private
 * window and can come back empty anywhere.
 */
const QUEUE_KEY = "warehouse-wizard-offline-queue-v1";

export function loadOfflineQueue(): OfflineCommand[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(queue: OfflineCommand[]) {
  try {
    if (queue.length) localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    else localStorage.removeItem(QUEUE_KEY);
  } catch {
    // A full or blocked store must not take the app down mid-submit.
  }
}

/**
 * The last state the server handed us, kept per device so a reload with no
 * signal still has something to draw. Without it, a reload while offline showed
 * "Could not load data": the service worker only caches this origin, and the
 * data comes from Supabase. The crew could not even see the queue they were
 * carrying, let alone add to it. Stored without the queue - that has its own key.
 */
const SNAPSHOT_KEY = "warehouse-wizard-last-sync-v1";

export function loadSnapshot(userId: string): AppState | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || parsed.userId !== userId || !parsed.state?.materials) return null;
    return sanitizeStoredState({ ...parsed.state, offlineQueue: [] });
  } catch {
    return null;
  }
}

export function saveSnapshot(userId: string, state: AppState) {
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ userId, savedAt: new Date().toISOString(), state: { ...state, offlineQueue: [] } }));
  } catch {
    // Over quota or blocked: the live app is unaffected, only the fallback is.
  }
}

export function canManage(role: Role | string) {
  return role === "admin" || role === "manager";
}

export function canAdmin(role: Role | string) {
  return role === "admin";
}

/**
 * Who is signed in, or null when that is not yet known.
 *
 * Never guess. The only two sources that actually identify the person are the
 * profile fetched for this session and a users row whose id IS the session id;
 * anything else is somebody else. Returning null is what lets the caller hold
 * the screen instead of drawing a stranger's account - see the call site.
 */
export function signedInUser(profile: User | null, users: User[], sessionUserId: string | null) {
  if (profile) return profile;
  if (!sessionUserId) return null;
  return users.find((user) => user.id === sessionUserId) ?? null;
}

export function App() {
  const queryClient = useQueryClient();
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  const [profile, setProfile] = useState<User | null>(null);
  // The queue is read here rather than in an effect, so it is in state from the
  // first render. Live verification caught two faults in the effect version: the
  // save effect fired on mount with an empty queue and cleared the store before
  // anything had restored it, and the restore hung off remoteState, which never
  // arrives while the device is offline - exactly when the queue is needed.
  const [state, setStateInner] = useState(() => {
    const initial = loadDemoState();
    const queued = loadOfflineQueue();
    return queued.length ? { ...initial, offlineQueue: queued } : initial;
  });
  const [tab, setTab] = useState<Tab>("home");
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  // Non-null exactly while photos are going up, so the screen can say so.
  const [mediaUpload, setMediaUpload] = useState<MediaUploadProgress | null>(null);
  // Photos already on disk that the server does not have yet.
  const [pendingPhotos, setPendingPhotos] = useState(0);
  // Whether this account is still on one of the two shared passwords.
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const drainRef = useRef<(() => Promise<number>) | null>(null);
  // A browser with no IndexedDB (a locked-down work profile, private mode on
  // some builds) still works - it just cannot carry photos across a restart,
  // which is what it did before this existed.
  const pendingMedia = useMemo(
    () => (pendingMediaSupported() ? indexedDbPendingMediaStore : memoryPendingMediaStore()),
    [],
  );
  const goToFocus = (nextTab: Tab, focus: string) => { setTab(nextTab); setFocusTarget(focus); };
  const { showToast } = useToast();
  const [confetti, setConfetti] = useState(false);
  const [sheet, setSheet] = useState<null | { title: string; content: React.ReactNode }>(null);
  const [graphModal, setGraphModal] = useState<GraphType | null>(null);
  const [currentTheme, setCurrentTheme] = useState<Theme>(() => {
    const t = loadTheme();
    applyTheme(t);
    return t;
  });
  const [uiStyle, setUiStyle] = useState<UIStyle>(() => {
    const s = loadUIStyle();
    applyUIStyle(s);
    return s;
  });
  const [showAppearance, setShowAppearance] = useState(false);
  const applyPreferredTheme = React.useCallback((mode: "light" | "dark") => {
    const next = mode === "dark" ? themes.midnight : themes.waterproofing;
    setCurrentTheme(next);
    applyTheme(next);
  }, []);
  const [themePreference, setThemePreference] = useThemePreference(applyPreferredTheme);

  const handleUIStyleChange = (next: UIStyle) => {
    setUiStyle(next);
    applyUIStyle(next);
    saveUIStyle(next);
  };

  const openThemeSheet = () => setShowAppearance(true);

  const remoteMode = !DEMO_MODE;
  // True while the screen is drawn from the last synced copy because the server
  // could not be reached. Cleared the moment live data arrives.
  const [usingSnapshot, setUsingSnapshot] = useState(false);
  const hasSnapshot = useMemo(() => Boolean(sessionUserId && loadSnapshot(sessionUserId)), [sessionUserId]);
  const { data: remoteState, isLoading, error, fetchStatus } = useQuery({
    queryKey: ["app-state", sessionUserId],
    queryFn: () => loadRemoteState(sessionUserId!),
    enabled: remoteMode && Boolean(sessionUserId),
    // With a synced copy on this device, one failed attempt is enough to draw
    // from it - the default three retries at 1/2/4 s (and the cycles layered on
    // top of them) left a crew member staring at "Loading" for 26-35 s before the
    // fallback appeared. A first-ever load has nothing to fall back to, so it
    // keeps the retries.
    retry: hasSnapshot ? false : 3,
    // While drawing from the snapshot, keep asking: react-query only refetches
    // on its own when the tab regains focus or the radio comes back, and neither
    // happens when the phone never lost signal and only the server was out of reach.
    refetchInterval: usingSnapshot ? 15_000 : false,
  });
  // A dead radio does not error: react-query pauses the fetch until "online".
  // That must count as unreachable too, or the fallback below never engages and
  // the screen would draw the seeded demo state under the person's real queue.
  const unreachable = Boolean(error) || fetchStatus === "paused";

  useEffect(() => {
    if (!remoteMode || !supabase) return;
    supabase.auth.getSession().then(({ data }) => setSessionUserId(data.session?.user.id ?? null));
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      setSessionUserId(session?.user.id ?? null);
      setProfile(null);
    });
    return () => authListener.subscription.unsubscribe();
  }, [remoteMode]);

  useEffect(() => {
    if (!remoteMode || !sessionUserId) return;
    loadProfile(sessionUserId).then(setProfile).catch(() => setProfile(null));
  }, [remoteMode, sessionUserId]);

  useEffect(() => {
    // Keep anything still waiting to sync: remoteState always carries an empty
    // queue, so replacing state wholesale threw away work that had not been sent.
    // The queue is also laid back over the server copy, otherwise a refetch made
    // a ticked task go blank and a deducted count jump back while still pending.
    if (!remoteState) return;
    if (sessionUserId) saveSnapshot(sessionUserId, remoteState);
    setUsingSnapshot(false);
    setStateInner((current) => {
      const queue = current?.offlineQueue ?? [];
      return { ...applyQueuedCommands(remoteState, queue), offlineQueue: queue };
    });
  }, [remoteState, sessionUserId]);

  useEffect(() => {
    // The fetch failed and nothing is cached in memory: fall back to the last
    // synced copy for this person, with their queue on top, rather than a dead
    // "Could not load data" screen. react-query refetches on reconnect, and the
    // effect above replaces this the moment it succeeds.
    if (!remoteMode || !unreachable || remoteState || !sessionUserId) return;
    const snapshot = loadSnapshot(sessionUserId);
    if (!snapshot) return;
    setStateInner((current) => {
      const queue = current?.offlineQueue ?? [];
      return { ...applyQueuedCommands({ ...snapshot, currentUserId: sessionUserId }, queue), offlineQueue: queue };
    });
    setUsingSnapshot(true);
  }, [remoteMode, unreachable, remoteState, sessionUserId]);

  // Write the queue down whenever it changes, so a reload or a killed tab does not
  // lose it. Skipping the first run matters: an empty queue clears the store, and
  // on mount this would otherwise erase the very thing the initialiser just read.
  const queueHydrated = useRef(false);
  useEffect(() => {
    if (!queueHydrated.current) { queueHydrated.current = true; return; }
    saveOfflineQueue(state.offlineQueue);
  }, [state.offlineQueue]);

  const setState = (next: AppState | ((current: AppState) => AppState)) => {
    setStateInner((current) => {
      const updated = typeof next === "function" ? next(current) : next;
      persistDemo(updated);
      return updated;
    });
  };

  useEffect(() => {
    if (!mediaUpload) return;
    // Closing the app was what lost his ten photos: the browser suspends the
    // tab and every upload still queued dies without a word.
    const hold = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", hold);
    return () => window.removeEventListener("beforeunload", hold);
  }, [mediaUpload]);

  /**
   * Photos left on the phone go up by themselves - when the app is opened and
   * again the moment the signal comes back. This is what makes a log filed in
   * a parkade arrive complete without anybody remembering to go back for it.
   *
   * Held in a ref because the handler is defined below the loading and
   * sign-in returns, and a hook cannot live down there.
   */
  /**
   * Ask for a personal password before showing anything else.
   *
   * Fails open on purpose: if the column is not there yet, or the read fails,
   * nobody is locked out of the tool over it. A prompt that blocks the crew
   * from filing a log because a migration has not run would be worse than the
   * problem it is solving.
   */
  useEffect(() => {
    if (!remoteMode || !sessionUserId || !supabase) return;
    let cancelled = false;
    void supabase
      .from("profiles")
      .select("must_change_password")
      .eq("id", sessionUserId)
      .maybeSingle()
      .then(({ data, error }: { data: Record<string, unknown> | null; error: unknown }) => {
        if (cancelled || error) return;
        setMustChangePassword(Boolean(data?.must_change_password));
      }, () => undefined);
    return () => { cancelled = true; };
  }, [remoteMode, sessionUserId]);

  useEffect(() => {
    if (!sessionUserId) return;
    const run = () => { void drainRef.current?.(); };
    // A moment to let the sign-in settle and the log rows land, or the first
    // sweep fails every foreign key and achieves nothing.
    const timer = setTimeout(run, 2000);
    window.addEventListener("online", run);
    return () => { clearTimeout(timer); window.removeEventListener("online", run); };
  }, [sessionUserId]);

  const notify = (message: string) => showToast(message, /failed|could not|delete failed|sync failed/i.test(message) ? "bad" : /offline|queued|pending/i.test(message) ? "warn" : "good");

  // Signed in, the only honest answers are "this is you" and "I do not know yet".
  //
  // This used to end in `?? state.users[0]`, which is neither. `profile` is null
  // for the first render after any sign-in - it is fetched in an effect - and the
  // users list still belongs to whoever was signed in before, so on a shared
  // phone or the office machine `find` missed and the app drew the FIRST ROW OF
  // profiles as the person at the keyboard. That row has no ORDER BY behind it,
  // so it is whatever Postgres hands back first and it changes as rows are
  // updated: today Ray, when the client hit this J. Thorpe. Jordan Rogers signed
  // in as an admin and got a crew member's account, with that crew member's role
  // deciding what he was allowed to see.
  //
  // So remote mode resolves to null instead, and the guard below holds the screen
  // rather than guessing. Demo mode keeps the fallback - there is no session
  // there, users[0] IS the intended default, and nobody's identity is at stake.
  const currentUser = remoteMode
    ? signedInUser(profile, state.users, sessionUserId)
    : state.users.find((user) => user.id === state.currentUserId) ?? state.users[0];
  const pendingCount = state.offlineQueue.length;
  // A command the server keeps refusing used to sit in "pending sync" forever with
  // no way to see why or clear it - it carries lastError now, so say so. The
  // ZZTEST5 daily log did exactly this: queued minutes before the award function
  // that handles it was deployed, then stuck behind a permanent rejection.
  const stuckWork = state.offlineQueue.filter((command) => command.lastError);
  const describeCommand = (command: OfflineCommand) =>
    command.type === "log_materials" ? `Materials logged ${formatDate(command.queuedAt)}`
    : command.type === "daily_log" ? `Daily log ${formatDate(command.queuedAt)}`
    : command.type === "truck_log" ? `Truck log ${formatDate(command.queuedAt)}`
    : `Task marked done ${formatDate(command.queuedAt)}`;
  const discardStuck = (commandId: string) => {
    setState((current) => ({ ...current, offlineQueue: current.offlineQueue.filter((item) => item.id !== commandId) }));
    notify("Removed from the sync queue. It was not saved to the server.");
  };
  const [title, sub] = tabTitles[tab];

  /*
   * Finance used to be redirected straight to Reports, because V22 said they
   * needed reports and nothing else. On 13 October that became "Admin, Manager
   * and Finance can see anything", so they land on Home like everyone else and
   * reach Reports from the nav.
   */

  useEffect(() => {
    const flush = async () => {
      if (!remoteMode || !navigator.onLine || state.offlineQueue.length === 0) return;
      const remaining = await drainOfflineQueue(state.offlineQueue, {
        logMaterials: replayCommand,
        completeTask: replayCommand,
        saveTruckLog: replayCommand,
        saveDailyLog: replayCommand,
      });
      setState((current) => ({ ...current, offlineQueue: remaining }));
      if (remaining.length === 0) {
        notify("Pending sync complete");
        queryClient.invalidateQueries({ queryKey: ["app-state"] });
      }
    };
    window.addEventListener("online", flush);
    flush();
    return () => window.removeEventListener("online", flush);
    // remoteState is a dependency on purpose: fresh data means the server is
    // reachable again, and that is the moment to retry - the "online" event does
    // not fire when the radio never dropped and only the server was out of reach.
  }, [remoteMode, state.offlineQueue.length, remoteState]);

  if (remoteMode && !sessionUserId) return <LoginScreen />;
  // Before the app, not inside it: the whole point is that nothing is recorded
  // against a shared login once this is switched on.
  if (remoteMode && mustChangePassword) {
    return <SetYourPasswordScreen userId={sessionUserId!} onDone={() => setMustChangePassword(false)} />;
  }
  // Once the snapshot is on screen, a later attempt going back to "pending" must
  // not pull the "Loading" shell over it.
  if (remoteMode && isLoading && !usingSnapshot) return <ShellMessage title="Loading Warehouse Wizard" detail="Pulling live Supabase data." />;
  if (remoteMode && unreachable && !remoteState && !usingSnapshot) {
    return <ShellMessage title="Could not load data" detail={error ? String((error as Error).message) : "No connection, and nothing has been synced on this device yet."} />;
  }
  // Signed in, but we cannot yet say who. Waiting is the only safe answer: the
  // alternative is drawing somebody else's account, which is what used to happen.
  if (!currentUser) return <ShellMessage title="Signing you in" detail="Checking your account." />;

  const invalidateRemote = () => {
    if (remoteMode) queryClient.invalidateQueries({ queryKey: ["app-state"] });
  };

  const patchState = (fn: (draft: AppState) => AppState, message?: string) => {
    setState(fn);
    if (message) notify(message);
  };

  const switchDemoUser = (userId: string) => {
    patchState((current) => ({ ...current, currentUserId: userId }), "Signed in as demo user");
    setSheet(null);
  };

  const toggleTask = (taskId: string) => {
    // Everything with an effect - the remote write, the points, the toast, the
    // confetti timer - is worked out here and runs exactly once. It all used to
    // sit inside the patchState updater, which React is free to run more than
    // once for a single dispatch; the duplicate write is idempotent behind the
    // unique constraint, but the second run still re-fired the toast and timer.
    // The updater below only derives state now, which is all it should ever do.
    const task = state.truckTasks.find((item) => item.id === taskId);
    if (!task) return;
    const pk = periodKey(task.freq);
    const userId = state.currentUserId;
    const existing = state.taskCompletions.find(
      (completion) => completion.userId === userId && completion.taskId === task.id && completion.periodKey === pk,
    );
    const completions = existing
      ? state.taskCompletions.filter((completion) => completion.id !== existing.id)
      : [...state.taskCompletions, { id: id("tc"), userId, taskId: task.id, periodKey: pk, completedAt: new Date().toISOString() }];
    const evaluated = evaluateDailyPoints({ ...state, taskCompletions: completions }, userId);
    const queueItem = { id: id("oq"), type: "complete_task" as const, userId, taskId, periodKey: pk, queuedAt: new Date().toISOString() };
    const queueNow = remoteMode && !navigator.onLine && !existing;

    patchState((current) => ({
      ...current,
      taskCompletions: completions,
      pointsEvents: [...current.pointsEvents, ...evaluated.events],
      streaks: upsertStreak(current.streaks, evaluated.streak),
      offlineQueue: queueNow ? [...current.offlineQueue, queueItem] : current.offlineQueue,
    }));

    if (evaluated.events.some((event) => event.type === "daily_100")) {
      setConfetti(true);
      window.setTimeout(() => setConfetti(false), 1800);
      notify("100% complete. +25 points awarded.");
    }
    if (remoteMode && navigator.onLine) {
      const syncCompletion = existing ? deleteCompletion(userId, taskId, pk) : upsertCompletion(userId, taskId, pk);
      syncCompletion
        .then(() => persistPoints(evaluated.events, evaluated.streak))
        .then(invalidateRemote)
        .catch(() => {
          notify("Task saved locally; it will sync when connection returns.");
          if (!existing) setState((latest) => ({ ...latest, offlineQueue: [...latest.offlineQueue, queueItem] }));
        });
    }
  };

  const submitTransactions = (txs: Omit<Transaction, "id" | "ts">[], chosenDate?: string) => {
    // The insert used to be fired from inside the state updater. React may run an
    // updater more than once for a single dispatch, and every run sent another
    // POST - with the transactions_apply_stock trigger behind this table, a
    // duplicate deducts the same material twice. Everything with an effect now
    // happens here, exactly once, and the updater only derives state.
    const dated = txs.map((tx) => ({ ...tx, id: id("tx"), ts: combineDateWithNow(chosenDate) }));
    // Minted here, not at replay time, so the same row ids are used however many
    // times this command is retried.
    const stamped = txs.map((tx) => ({ ...tx, ts: combineDateWithNow(chosenDate) }));
    const queueItem = { id: id("oq"), type: "log_materials" as const, transactions: stamped, rowIds: txs.map(() => crypto.randomUUID()), queuedAt: new Date().toISOString() };
    const queueNow = remoteMode && !navigator.onLine;
    patchState((current) => ({
      ...current,
      transactions: [...dated, ...current.transactions],
      materials: applyTransactions(current.materials, dated),
      offlineQueue: queueNow ? [...current.offlineQueue, queueItem] : current.offlineQueue,
    }), navigator.onLine || !remoteMode ? "Log submitted" : "Saved offline. It will sync when connection returns.");
    if (remoteMode && navigator.onLine) {
      // Sent with the same row ids the queued copy carries, so if this attempt
      // did land before failing, the replay is a no-op rather than a second deduction.
      insertTransactions(stamped, queueItem.rowIds)
        .then(invalidateRemote)
        .catch(() => {
          notify("Saved offline. It will sync when connection returns.");
          setState((latest) => ({ ...latest, offlineQueue: [...latest.offlineQueue, queueItem] }));
        });
    }
  };

  const setExactCount = (material: Material, targetQty: number) => {
    const delta = setExactCountDelta(material.qty, targetQty);
    if (delta === 0) return notify("Count is already exact");
    submitTransactions([{ materialId: material.id, qty: delta, type: "adjust", userId: currentUser.id, note: `Set exact count to ${targetQty}` }]);
    setSheet(null);
  };

  /**
   * `companionQty` records the product that goes with the one being named -
   * the shot fired with a Ucan pin. The crew write "shot and pins" and mean
   * both, and resolving the pins alone has already lost the shot twice.
   */
  const resolveTransaction = (transactionId: string, materialId: string, qty: number, unit?: MaterialUnit, companionQty?: number) => {
    const original = state.transactions.find((item) => item.id === transactionId);
    const pairing = companionMaterial(state, materialId);
    const companion = original && pairing && companionQty && companionQty > 0
      ? buildCompanionTransaction(original, pairing.id, companionQty)
      : undefined;
    let resolved: Transaction | undefined;
    patchState((current) => {
      const applied = resolveNeedsReviewTransaction(current, transactionId, materialId, qty, unit, companion);
      resolved = applied.transactions.find((item) => item.id === transactionId);
      return applied;
    }, companion && pairing ? `Resolved, with ${pairing.name} recorded alongside it` : "Item resolved");
    if (!remoteMode || !resolved) return;
    // The row itself is resolved first. Writing the companion first and then
    // failing would leave the row on the review list with the shot already
    // filed, and the next attempt would file it a second time.
    updateResolvedTransaction(resolved)
      .then(() => (companion ? insertReviewRows([companion]) : undefined))
      .then(invalidateRemote)
      .catch((err: Error) => notify(companion
        ? `Resolve sync failed: ${err.message}. Check whether ${pairing?.name} was recorded.`
        : `Resolve sync failed: ${err.message}`));
  };

  /**
   * One log line, several products: give each its own review row.
   *
   * The siblings are written before the original is narrowed, so a failure
   * part way through leaves the whole line on screen. Narrowing first and
   * then failing would delete the very products this is meant to recover.
   */
  const splitTransaction = (transactionId: string, pieces: ReviewSplitPiece[]) => {
    const original = state.transactions.find((item) => item.id === transactionId);
    if (!original || pieces.length < 2) return;
    const [first, ...rest] = pieces;
    const siblings = splitReviewPieces(original, rest);
    const applyLocally = (message: string) =>
      patchState((current) => applyReviewSplit(current, transactionId, first, siblings), message);
    if (!remoteMode) return applyLocally(`Split into ${pieces.length} items`);
    const line = original.rawItemText?.trim();
    insertReviewRows(siblings)
      .then(() => updateReviewRawText(
        transactionId,
        first.rawItemText.trim(),
        first.rawQtyText?.trim() || undefined,
        line ? `Split from the log line: ${line}` : undefined,
      ))
      .then(() => {
        applyLocally(`Split into ${pieces.length} items`);
        invalidateRemote();
      })
      .catch((err: Error) => notify(`Split failed to save: ${err.message}`));
  };

  /**
   * Clear a needs-review row that was never a material to begin with.
   *
   * The Sept 4 import made needs-review transactions out of free-text work
   * descriptions. Resolve wants a real item and a quantity, so those rows had
   * no way out of the list at all. The row is kept, only hidden from review.
   */
  const dismissTransaction = (transactionId: string) => {
    patchState((current) => ({
      ...current,
      transactions: current.transactions.map((item) =>
        item.id === transactionId ? { ...item, reviewDismissedAt: new Date().toISOString() } : item),
    }), "Marked as not a material");
    if (remoteMode) {
      dismissTransactionReview(transactionId, currentUser.id).then(invalidateRemote).catch((err: Error) => notify(err.message));
    }
  };

  /**
   * The project manager sends tomorrow's load-in list.
   *
   * Files go up after the list itself is saved, so a failed upload costs an
   * attachment rather than the whole list - the crew can still load from it.
   */
  const saveLoadIn = (input: NewLoadIn) => {
    if (!remoteMode) return notify("Load-in lists need the live database.");
    const now = new Date().toISOString();
    const loadIn: ProjectLoadIn = {
      id: crypto.randomUUID(),
      siteId: input.siteId,
      serviceId: input.serviceId,
      loadInDate: input.loadInDate,
      notes: input.notes,
      assignedTo: input.assignedTo,
      createdBy: currentUser.id,
      createdAt: now,
      submittedAt: now,
    };
    insertLoadIn(loadIn, input.items)
      .then(async (saved) => {
        for (const file of input.files) {
          try {
            await uploadLoadInFile(saved.id, file, currentUser.id);
          } catch (err) {
            notify((err as Error).message);
          }
        }
        invalidateRemote();
        notify(`Load-in sent to ${userName(state, input.assignedTo ?? "")}.`);
        setSheet(null);
      })
      .catch((err: Error) => notify(err.message));
  };

  const toggleLoadInItem = (itemId: string, done: boolean) => {
    patchState((current) => ({
      ...current,
      loadInItems: current.loadInItems.map((item) => item.id === itemId
        ? { ...item, doneAt: done ? new Date().toISOString() : undefined, doneBy: done ? currentUser.id : undefined }
        : item),
    }), done ? "Loaded" : "Unticked");
    if (remoteMode) {
      setLoadInItemDone(itemId, done, currentUser.id).then(invalidateRemote).catch((err: Error) => notify(err.message));
    }
  };

  /** 50 points, and the server checks every item is ticked before it pays. */
  const reassignLoadInTo = (loadIn: ProjectLoadIn, nextUserId: string) => {
    if (!remoteMode) return notify("Load-in lists need the live database.");
    if (!nextUserId || nextUserId === loadIn.assignedTo) return;
    const name = state.users.find((item) => item.id === nextUserId)?.name ?? "that crew member";
    patchState((current) => ({
      ...current,
      loadIns: current.loadIns.map((item) => (item.id === loadIn.id ? { ...item, assignedTo: nextUserId } : item)),
    }), `Load-in moved to ${name}`);
    reassignLoadIn(loadIn.id, nextUserId).then(invalidateRemote).catch((err: Error) => notify(`Reassign failed: ${err.message}`));
  };

  const editLoadInItem = (item: ProjectLoadInItem, label: string) => {
    if (!remoteMode) return notify("Load-in lists need the live database.");
    patchState((current) => ({
      ...current,
      loadInItems: current.loadInItems.map((row) => (row.id === item.id ? { ...row, label } : row)),
    }), "Item updated");
    renameLoadInItem(item.id, label).then(invalidateRemote).catch((err: Error) => notify(err.message));
  };

  const removeLoadInItem = (item: ProjectLoadInItem) => {
    if (!remoteMode) return notify("Load-in lists need the live database.");
    patchState((current) => ({
      ...current,
      loadInItems: current.loadInItems.filter((row) => row.id !== item.id),
    }), `Removed ${item.label}`);
    deleteLoadInItem(item.id).then(invalidateRemote).catch((err: Error) => notify(`Could not remove that item: ${err.message}`));
  };

  const completeLoadIn = (loadIn: ProjectLoadIn) => {
    const recipient = loadIn.assignedTo ?? currentUser.id;
    const event: PointsEvent = {
      id: id("pe"),
      userId: recipient,
      type: "load_in_complete",
      points: 50,
      reason: "Project load-in completed",
      ref: `loadin:${loadIn.id}`,
      ts: new Date().toISOString(),
    };
    patchState((current) => ({
      ...current,
      loadIns: current.loadIns.map((item) => item.id === loadIn.id ? { ...item, completedAt: event.ts } : item),
      pointsEvents: [event, ...current.pointsEvents],
    }), "Load-in complete - 50 points");
    if (remoteMode) {
      markLoadInComplete(loadIn.id)
        .then(() => persistPoints([event]))
        .then(invalidateRemote)
        .catch((err: Error) => notify(err.message));
    }
  };

  const saveMaterial = (material: Material, includeQty = true) => {
    const materialToSave = applyCostChangeFlag(state.materials.find((item) => item.id === material.id), material);
    patchState((current) => ({
      ...current,
      materials: current.materials.some((item) => item.id === material.id)
        ? current.materials.map((item) => (item.id === material.id ? materialToSave : item))
        : [materialToSave, ...current.materials],
    }), "Material saved");
    if (remoteMode) upsertMaterial(materialToSave, includeQty).then(invalidateRemote).catch((err) => notify(`Material sync failed: ${err.message}`));
  };

  const saveSite = (site: Site) => {
    patchState((current) => ({ ...current, sites: current.sites.some((item) => item.id === site.id) ? current.sites.map((item) => item.id === site.id ? site : item) : [...current.sites, site] }), "Site added");
    if (remoteMode) upsertSite(site).then(invalidateRemote).catch((err) => notify(`Site sync failed: ${err.message}`));
  };

  const saveTool = (tool: ToolItem, message = "Tool updated") => {
    patchState((current) => ({ ...current, tools: current.tools.some((item) => item.id === tool.id) ? current.tools.map((item) => item.id === tool.id ? tool : item) : [...current.tools, tool] }), message);
    if (remoteMode) updateTool(tool).then(invalidateRemote).catch((err) => notify(`Tool sync failed: ${err.message}`));
  };

  /**
   * Retire a record, or remove it outright when nothing points at it.
   *
   * The database decides which is allowed: the delete policies check for
   * history, so attempting to delete a product that has been used comes back
   * as a refusal rather than quietly changing a signed-off month.
   */
  const retireRecord = (table: "materials" | "tools" | "trucks" | "sites", id: string, active: boolean, labels?: { on: string; off: string }) => {
    if (!remoteMode) return notify("This needs the live database.");
    const key = ({ materials: "materials", tools: "tools", trucks: "trucks", sites: "sites" } as const)[table];
    patchState((current) => ({
      ...current,
      [key]: (current[key] as Array<{ id: string }>).map((row) => (row.id === id ? { ...row, active } : row)),
    }) as AppState, active ? (labels?.on ?? "Back in use") : (labels?.off ?? "Marked inactive"));
    setRecordActive(table, id, active).then(invalidateRemote).catch((err: Error) => notify(err.message));
  };

  const removeRecord = (table: "materials" | "tools" | "trucks" | "sites", id: string) => {
    if (!remoteMode) return notify("This needs the live database.");
    deleteRecord(table, id)
      .then(() => { invalidateRemote(); notify("Deleted"); })
      .catch((err: Error) => notify(err.message));
  };

  const addTruckFile = (file: TruckFile) =>
    patchState((current) => ({ ...current, truckFiles: [file, ...current.truckFiles] }), "File added");

  const removeTruckFile = (id: string) => {
    patchState((current) => ({ ...current, truckFiles: current.truckFiles.filter((row) => row.id !== id) }), "File removed");
    deleteTruckFile(id).then(invalidateRemote).catch((err: Error) => notify(err.message));
  };

  const editMaintenance = (id: string, description: string, deadlineAt?: string) => {
    if (!remoteMode) return notify("This needs the live database.");
    patchState((current) => ({
      ...current,
      maintenanceRequests: current.maintenanceRequests.map((row) => (row.id === id ? { ...row, description, deadlineAt } : row)),
    }), "Request updated");
    editMaintenanceRequest(id, description, deadlineAt).then(invalidateRemote).catch((err: Error) => notify(err.message));
  };

  /**
   * An edit, and - since Tara's 4 December request - possibly a move to a
   * different job.
   *
   * A job change is not a field change: the material lines are found by job,
   * service and date, so they have to travel with the log or the move loses
   * them. The form already refuses the two unsafe shapes of day, and the rule
   * is checked again here because the form was opened against a snapshot of
   * the state and someone else may have filed a log on either job since.
   */
  const editDailyLog = (log: DailyLog) => {
    if (!remoteMode) return notify("This needs the live database.");
    const before = state.dailyLogs.find((item) => item.id === log.id);
    if (before && before.siteId !== log.siteId) {
      const plan = planDailyLogJobMove(state, before, log.siteId);
      if (!plan.ok) {
        const clashOn = plan.reason === "destination-taken" ? log.siteId : before.siteId;
        return notify(dailyLogJobMoveRefusal(plan.reason, serviceName(state, before.serviceId), siteName(state, clashOn), formatDate(before.date)));
      }
      const moving = new Set(plan.lines.map((line) => line.id));
      patchState((current) => ({
        ...current,
        dailyLogs: current.dailyLogs.map((item) => (item.id === log.id ? log : item)),
        transactions: current.transactions.map((tx) => (moving.has(tx.id) ? { ...tx, siteId: log.siteId } : tx)),
      }), moving.size ? `Moved to ${siteName(state, log.siteId)}, with ${moving.size} material ${moving.size === 1 ? "line" : "lines"}` : `Moved to ${siteName(state, log.siteId)}`);
      moveDailyLogToJob(log, [...moving]).then(invalidateRemote).catch((err: Error) => notify(err.message));
      return;
    }
    patchState((current) => ({
      ...current,
      dailyLogs: current.dailyLogs.map((item) => (item.id === log.id ? log : item)),
    }), "Daily log updated");
    updateDailyLog(log).then(invalidateRemote).catch((err: Error) => notify(err.message));
  };

  /**
   * Deleting a log has to take its 5 points back with it, or a duplicate stays
   * paid for after the duplicate is gone - see removeDailyLogEntry. The photos
   * go too: daily_log_media cascades on the row.
   */
  const removeDailyLog = (logId: string) => {
    if (!remoteMode) return notify("This needs the live database.");
    const applied = removeDailyLogEntry(state, logId);
    if (applied === state) return notify("That daily log is no longer here.");
    const reversal = applied.pointsEvents.find((event) => event.ref === `dailylog-removed:${logId}`);
    const poolDelta = applied.crewPoolPoints - state.crewPoolPoints;
    // The points come back BEFORE the row goes, and the screen only changes
    // once both have. Deleting first meant a rejected reversal - the
    // award-points function allows manual_adjust to admins only - left the log
    // gone and the 5 points still paid, which is the exact state this was
    // written to prevent. Reversal is idempotent on its ref, so a retry after
    // a failed delete cannot charge twice.
    (reversal ? persistPoints([reversal]) : poolDelta !== 0 ? addToCrewPool(poolDelta) : Promise.resolve())
      .then(() => deleteRecord("daily_logs", logId))
      .then(() => patchState((current) => removeDailyLogEntry(current, logId), "Daily log deleted"))
      .then(invalidateRemote)
      .catch((err: Error) => notify(err.message));
  };

  /** What a vehicle should be carrying. Zero takes the line off the truck. */
  const setTruckInventory = (truckId: string, materialId: string, qty: number) => {
    if (!remoteMode) return notify("Truck inventory needs the live database.");
    patchState((current) => ({
      ...current,
      truckInventory: qty > 0
        ? current.truckInventory.some((line) => line.truckId === truckId && line.materialId === materialId)
          ? current.truckInventory.map((line) => (line.truckId === truckId && line.materialId === materialId ? { ...line, qty } : line))
          : [...current.truckInventory, { id: crypto.randomUUID(), truckId, materialId, qty }]
        : current.truckInventory.filter((line) => !(line.truckId === truckId && line.materialId === materialId)),
    }));
    setTruckInventoryRemote(truckId, materialId, qty).then(invalidateRemote)
      .catch((err: Error) => notify(`Truck inventory did not save: ${err.message}`));
  };

  const saveTruckRecord = (truck: Truck, message = "Truck updated") => {
    patchState((current) => ({ ...current, trucks: current.trucks.some((item) => item.id === truck.id) ? current.trucks.map((item) => item.id === truck.id ? truck : item) : [...current.trucks, truck] }), message);
    if (remoteMode) upsertTruck(truck).then(invalidateRemote).catch((err) => notify(`Truck sync failed: ${err.message}`));
  };

  const saveTruck = (log: Omit<TruckLog, "id" | "ts">, chosenDate?: string) => {
    patchState((current) => {
      const fullLog = { ...log, id: id("tl"), ts: combineDateWithNow(chosenDate) };
      const applied = applyTruckLog(current, fullLog);
      const queueItem = { id: id("oq"), type: "truck_log" as const, log, rowId: crypto.randomUUID(), autoTaskIds: applied.autoTaskIds, pointsEvents: applied.pointsEventsCreated, streak: applied.streaks.find((row) => row.userId === log.driverId), queuedAt: new Date().toISOString() };
      if (remoteMode && navigator.onLine) saveRemoteTruckLog(log, applied.autoTaskIds, applied.pointsEventsCreated, applied.streaks.find((row) => row.userId === log.driverId)).then(invalidateRemote).catch(() => setState((latest) => ({ ...latest, offlineQueue: [...latest.offlineQueue, queueItem] })));
      return { ...current, trucks: applied.trucks, truckLogs: applied.truckLogs, taskCompletions: applied.taskCompletions, pointsEvents: applied.pointsEvents, streaks: applied.streaks, offlineQueue: remoteMode && !navigator.onLine ? [...current.offlineQueue, queueItem] : current.offlineQueue };
    }, "Truck log saved");
    setSheet(null);
  };

  const saveTask = (task: TruckTask) => {
    patchState((current) => ({ ...current, truckTasks: current.truckTasks.some((item) => item.id === task.id) ? current.truckTasks.map((item) => item.id === task.id ? task : item) : [...current.truckTasks, task] }), "Task saved");
    if (remoteMode) upsertTask(task).then(invalidateRemote).catch((err) => notify(`Task sync failed: ${err.message}`));
  };

  const removeTask = (taskId: string) => {
    patchState((current) => ({ ...current, truckTasks: current.truckTasks.filter((task) => task.id !== taskId) }), "Task deleted");
    if (remoteMode) deleteTask(taskId).then(invalidateRemote).catch((err) => notify(`Task delete failed: ${err.message}`));
  };

  const submitMaintenance = (targetType: MaintenanceTargetType, targetId: string, targetLabel: string, description: string, deadlineAt?: string, chosenDate?: string) => {
    let created: MaintenanceRequest | undefined;
    patchState((current) => {
      const applied = submitMaintenanceRequest(current, current.currentUserId, targetType, targetId, targetLabel, description, deadlineAt, combineDateWithNow(chosenDate));
      created = applied.maintenanceRequests[0];
      return applied;
    }, "Maintenance request submitted");
    if (remoteMode && created) insertMaintenanceRequest(created).then(invalidateRemote).catch((err) => notify(`Maintenance request sync failed: ${err.message}`));
    setSheet(null);
  };

  /**
   * Photos and clips go up after the log row itself is in, so a storage
   * failure never costs the crew the written entry. They are not queued
   * offline: the files can be hundreds of megabytes and localStorage is the
   * wrong place for them, so an offline log says plainly that the photos
   * still need adding.
   */
  const attachDailyLogFiles = async (dailyLogId: string, files: File[]) => {
    // Shown before the first request, not after it. Jesse reported on
    // 24 November that there was "no upload progress bar on the screen": the
    // uploads only began once the log row came back from the server, so on a
    // weak signal there was a long silent gap where the app looked idle and he
    // left the screen - which is exactly what kills the uploads.
    setMediaUpload({ done: 0, total: files.length, failed: 0 });
    // On disk before a single byte is sent. Everything after this point can
    // fail - the signal, the tab being closed, the log still sitting in the
    // offline queue - without the photos being lost, because they are no
    // longer only in memory. This is the fix for "the crew can't add any
    // photos": nothing was rejecting them, they were being dropped before
    // they were ever sent.
    const saved = await savePendingMedia(pendingMedia, dailyLogId, files);
    setPendingPhotos((count) => count + saved.length);
    try {
      // Still three at a time with one retry - that is what cut Jesse's ten
      // photos from two minutes to forty seconds. The difference now is that
      // each one is removed from the phone only once the server has it.
      const { failures } = await uploadAllMedia(
        saved,
        async (item) => {
          await uploadDailyLogMedia(item.dailyLogId, item.file, currentUser.id);
          await pendingMedia.remove(item.id);
        },
        { onProgress: setMediaUpload },
      );
      setPendingPhotos((count) => Math.max(0, count - (saved.length - failures.length)));
      notify(failures.length ? pendingMediaNotice(failures.length) : mediaUploadSummary(files.length, []));
    } finally {
      setMediaUpload(null);
    }
    invalidateRemote();
  };

  /** Drain with the progress banner up, for an upload the person just started. */
  const uploadPendingWithBanner = async (total: number) => {
    setMediaUpload({ done: 0, total, failed: 0 });
    try {
      const { uploaded, pending } = await drainPendingMedia(
        pendingMedia,
        (dailyLogId, file) => uploadDailyLogMedia(dailyLogId, file, currentUser.id),
        { onProgress: (done, count) => setMediaUpload({ done, total: count, failed: 0 }) },
      );
      setPendingPhotos(pending);
      notify(pending === 0 ? mediaUploadSummary(uploaded, []) : pendingMediaNotice(pending));
    } finally {
      setMediaUpload(null);
    }
    invalidateRemote();
  };

  /**
   * Send anything still on the phone. Safe to call at any time: a photo whose
   * log has not reached the server yet simply fails the foreign key and is
   * kept for next time.
   */
  const drainPending = async () => {
    const { pending } = await drainPendingMedia(
      pendingMedia,
      (dailyLogId, file) => uploadDailyLogMedia(dailyLogId, file, currentUser.id),
    );
    setPendingPhotos(pending);
    if (pending === 0) invalidateRemote();
    return pending;
  };
  drainRef.current = drainPending;

  /**
   * Attach photos to a log that already exists.
   *
   * Without this there was no way back from a failed upload for anyone, at any
   * access level - the edit form has no photo field - so "add them again once
   * you are back on signal" was advice nobody could follow, and re-submitting
   * the whole log to carry the photos is what put duplicate logs in the data.
   * The database already allowed it: daily_log_media's insert policy is
   * `uploaded_by = auth.uid()`, so the person who did the work can attach to
   * their own log. Only the screen was missing.
   */
  const addDailyLogPhotos = (dailyLogId: string, files: File[]) => {
    if (!files.length) return;
    if (!remoteMode) return notify("Photos need the live database.");
    // navigator.onLine used to refuse the whole thing here. It reports false
    // on a flaky mobile connection even when a request would go through, and
    // this is the screen people reach for precisely when the signal is poor,
    // so a refusal was worse than an attempt. The files are on disk either
    // way now, so the attempt costs nothing and is retried by itself.
    void attachDailyLogFiles(dailyLogId, files);
  };

  const submitDailyLog = (input: Omit<DailyLog, "id" | "createdAt">, files: File[] = []) => {
    // Worked out here rather than inside the state updater. React only evaluates
    // an updater eagerly while its queue is empty, and this one is dispatched
    // straight after the transactions update from the same click - so it ran
    // late, the variables it used to assign were still undefined when the remote
    // insert was decided, and the log was never sent. The toast fired anyway, so
    // the entry looked saved and was gone on reload.
    // The id is a UUID minted here so the row can be queued and replayed against
    // the same primary key however many times it takes to reach the server.
    const applied = submitDailyLogDomain(state, state.currentUserId, input, new Date().toISOString(), crypto.randomUUID());
    if (applied === state) {
      notify("Daily log needs a job site, work completed, and what to do next time.");
      return;
    }
    const createdLog = applied.dailyLogs[0];
    const poolDelta = applied.crewPoolPoints - state.crewPoolPoints;
    const createdEvent = poolDelta === 0 ? applied.pointsEvents[0] : undefined;
    // The materials were queued a moment ago in the same click; the sentences
    // went straight to the server and were lost with no signal. Same treatment
    // for both now: queue when offline, and queue on failure.
    const queueItem = { id: id("oq"), type: "daily_log" as const, log: createdLog, poolDelta, event: createdEvent, queuedAt: createdLog.createdAt };
    const queueNow = remoteMode && !navigator.onLine;
    // Merged onto the latest state instead of replacing it, so the transactions
    // written moments earlier in the same click are not discarded.
    patchState((current) => ({
      ...current,
      dailyLogs: [createdLog, ...current.dailyLogs],
      crewPoolPoints: current.crewPoolPoints + poolDelta,
      pointsEvents: createdEvent ? [createdEvent, ...current.pointsEvents] : current.pointsEvents,
      offlineQueue: queueNow ? [...current.offlineQueue, queueItem] : current.offlineQueue,
    }), queueNow ? "Daily log saved offline. It will sync when connection returns." : "Daily log submitted");
    // Straight to disk, whichever way the log itself goes. The log id is
    // minted above and replayed against the same primary key, so these are
    // already pointing at the right row even while it sits in the queue.
    const photosOnDisk = files.length
      ? savePendingMedia(pendingMedia, createdLog.id, files).then((saved) => {
          setPendingPhotos((count) => count + saved.length);
        })
      : Promise.resolve();

    if (remoteMode && !queueNow) {
      // Only a failed insert is queued. Once the row is in, a points hiccup must
      // not replay the whole command and credit the pool a second time.
      insertDailyLog(createdLog).then(
        () => {
          if (files.length) void photosOnDisk.then(() => uploadPendingWithBanner(files.length));
          return (poolDelta > 0 ? addToCrewPool(poolDelta) : createdEvent ? persistPoints([createdEvent]) : Promise.resolve())
            .then(invalidateRemote)
            .catch((err) => notify(`Daily log points sync failed: ${err.message}`));
        },
        () => {
          // The queue itself is JSON in localStorage and still cannot carry a
          // File - but the photos are already on disk in IndexedDB against
          // this log's id, so they are no longer lost. Nobody has to remember
          // to go back and add them.
          notify(files.length
            ? `Daily log saved offline. ${files.length === 1 ? "The photo is" : `All ${files.length} photos are`} saved on this phone and will go up on their own once you are back on signal.`
            : "Daily log saved offline. It will sync when connection returns.");
          setState((latest) => ({ ...latest, offlineQueue: [...latest.offlineQueue, queueItem] }));
        },
      );
    } else if (files.length) {
      void photosOnDisk.then(() => {
        notify(`The log saved offline. ${files.length === 1 ? "The photo is" : `All ${files.length} photos are`} saved on this phone and will go up on their own once you are back on signal.`);
      });
    }
    setSheet(null);
  };

  const respondMaintenance = (requestId: string, note: string) => {
    let updated: MaintenanceRequest | undefined;
    patchState((current) => {
      const applied = respondToMaintenanceRequest(current, current.currentUserId, requestId, note);
      updated = applied.maintenanceRequests.find((item) => item.id === requestId);
      return applied;
    }, "Maintenance request resolved");
    if (remoteMode && updated) respondMaintenanceRequest(updated).then(invalidateRemote).catch((err) => notify(`Maintenance response sync failed: ${err.message}`));
  };

  const openToolsCheck = () => setSheet({
    title: "Check tools for job",
    content: <BulkToolSheet state={state} userId={currentUser.id} saveTool={saveTool} />,
  });

  const handlePrimaryAction = () => {
    if (CREW_HIDDEN_TABS.includes(tab) && !canManage(currentUser.role)) return setTab("home");
    if (tab === "tools") openToolsCheck();
    else setTab("log");
  };

  // Nothing floating over the Daily Log page. It said "Back" while actually
  // jumping to Inventory, it sat on top of the form, and the page already has
  // its own Submit daily log button at the end of the entry.
  const primaryActionLabel = tab === "log" ? null : tab === "tools" ? "Check tools" : "Submit log";

  return (
    <div className="app">
      <IntroVideo />
      <header className="top">
        <div className="brandrow">
          <div className="brand">
            <span className="logo" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><defs><linearGradient id="dl" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#00d4ff"/><stop offset="100%" stopColor="#0099cc"/></linearGradient></defs><path d="M12 2.5c3.5 4.2 6 7.4 6 10.6a6 6 0 1 1-12 0c0-3.2 2.5-6.4 6-10.6Z" fill="url(#dl)" /><path d="M9.5 13.5a2.5 2.5 0 0 0 2.5 2.5" stroke="#060d1a" strokeWidth="1.8" strokeLinecap="round" /></svg></span>
            <div>Van Isle Water Proofing+<small>Warehouse & Crew Ops</small></div>
          </div>
          <div className="brandrow-actions" style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
            <ThemeControl value={themePreference} onChange={setThemePreference} />
            <button className="theme-quick-btn" onClick={openThemeSheet} title="Appearance settings">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="5"/><path d="M12 1v6m0 6v6M1 12h6m6 0h6M3.93 3.93l4.24 4.24m5.66 5.66l4.24 4.24M3.93 20.07l4.24-4.24m5.66-5.66l4.24-4.24"/></svg>
            </button>
            <button className="whoami" onClick={() => DEMO_MODE
              ? setSheet({ title: "Choose demo user", content: <UserSheet state={state} switchUser={switchDemoUser} /> })
              : setSheet({ title: "Your account", content: <AccountSheet user={currentUser} onSignOut={() => { setSheet(null); signOut().catch((err: Error) => notify(`Sign out failed: ${err.message}`)); }} /> })}>
              <span className="av" style={{ background: currentUser.color }}>{initials(currentUser.name)}</span>
              <span>{currentUser.name} · {currentUser.role}</span>
            </button>
          </div>
        </div>
        <SuiteSwitcher current="warehouse" showOtherApps={canManage(currentUser.role)} />
        <div className="htitle">{title}</div>
        <div className="hsub">{[pendingCount ? `${pendingCount} pending sync` : "", usingSnapshot ? "Offline · showing last synced data" : "", sub].filter(Boolean).join(" · ")}</div>
      </header>

      <main>
        {mediaUpload && mediaUpload.total > 0 && <section className="attention-strip" aria-live="polite" aria-label="Photos uploading">
          <div className="attention-title"><span aria-hidden="true">↑</span><b>Attaching photos — {mediaUpload.done} of {mediaUpload.total}</b></div>
          <div className="tiny muted" style={{ padding: "8px 11px" }}>{mediaUpload.failed > 0 ? `${mediaUpload.failed} did not go up yet - they are saved on this phone and will be retried.` : "A photo takes a few seconds on site. You can leave this screen - they are saved on the phone and finish on their own."}</div>
        </section>}
        {/* Photos the phone is holding. Before this they were simply gone and
            the crew had no way of knowing, which is what "the crew can't add
            any photos" turned out to mean. */}
        {!mediaUpload && pendingPhotos > 0 && <section className="attention-strip" aria-live="polite" aria-label="Photos waiting to upload">
          <div className="attention-title"><span aria-hidden="true">↑</span><b>{pendingPhotos} {pendingPhotos === 1 ? "photo is" : "photos are"} waiting for a signal</b></div>
          <div className="tiny muted" style={{ padding: "8px 11px" }}>Saved on this phone. They go up on their own as soon as you are back in range - you do not need to add them again.{" "}
            <button className="link" onClick={() => { void drainRef.current?.(); }}>Try now</button>
          </div>
        </section>}
        {stuckWork.length > 0 && <section className="attention-strip" aria-label="Work that could not be sent">
          <div className="attention-title"><span aria-hidden="true">!</span><b>{stuckWork.length === 1 ? "One item could not be sent" : `${stuckWork.length} items could not be sent`}</b></div>
          {stuckWork.map((command) => <div className="line-item" key={command.id}>
            <div><b>{describeCommand(command)}</b><div className="tiny muted">{command.lastError}</div></div>
            <button className="link" onClick={() => discardStuck(command.id)}>Discard</button>
          </div>)}
          <div className="tiny muted" style={{ padding: "8px 11px" }}>These keep retrying. Discarding one removes it from this phone without saving it to the server.</div>
        </section>}
        {tab === "loadin" && <LoadInTab state={state} role={currentUser.role} userId={currentUser.id} openSheet={setSheet} saveLoadIn={saveLoadIn} onToggle={toggleLoadInItem} onComplete={completeLoadIn} onReassign={reassignLoadInTo} onRemoveItem={removeLoadInItem} onEditItem={editLoadInItem} />}
        {tab === "home" && <Home state={state} role={currentUser.role} userId={currentUser.id} setTab={setTab} goToFocus={goToFocus} openGraph={setGraphModal} toggleLoadInItem={toggleLoadInItem} completeLoadIn={completeLoadIn} />}
        <React.Suspense fallback={<TabSkeleton />}>
          {(["inventory", "tremco", "log", "tools", "trucks", "tasks"] as Tab[]).includes(tab) && <LazyOperationsTabs activeTab={tab as "inventory" | "tremco" | "log" | "tools" | "trucks" | "tasks"} state={state} role={currentUser.role} currentUser={currentUser} userId={currentUser.id} toggleTask={toggleTask} openSheet={setSheet} saveMaterial={saveMaterial} setExactCount={setExactCount} setTab={setTab} submitTransactions={submitTransactions} submitDailyLog={submitDailyLog} saveSite={saveSite} saveTool={saveTool} saveTruck={saveTruck} saveTruckRecord={saveTruckRecord} setTruckInventory={setTruckInventory} addTruckFile={addTruckFile} removeTruckFile={removeTruckFile} saveTask={saveTask} removeTask={removeTask} submitMaintenance={submitMaintenance} respondMaintenance={respondMaintenance} editMaintenance={editMaintenance} editDailyLog={editDailyLog} removeDailyLog={removeDailyLog} addDailyLogPhotos={addDailyLogPhotos} retireRecord={retireRecord} focusTarget={focusTarget} onFocusHandled={() => setFocusTarget(null)} />}
          {tab === "crew" && <LazyPeopleTab state={state} role={currentUser.role} setState={setState} openSheet={setSheet} />}
          {tab === "jobs" && <LazyJobsTab state={state} role={currentUser.role} saveSite={saveSite} setJobArchived={(id, archived) => retireRecord("sites", id, !archived, { on: "Job brought back", off: "Job archived" })} openSheet={setSheet} />}
          {tab === "admin" && <LazyAdminTab state={state} role={currentUser.role} notify={notify} remoteMode={remoteMode} saveMaterial={saveMaterial} currentTheme={currentTheme} onThemeChange={(theme) => { setCurrentTheme(theme); applyTheme(theme); saveTheme(theme); }} openThemeEditor={() => setShowAppearance(true)} setState={setState} openSheet={setSheet} focusTarget={focusTarget} onFocusHandled={() => setFocusTarget(null)} />}
          {tab === "cfo" && <LazyCfoTab state={state} role={currentUser.role} resolveTransaction={resolveTransaction} dismissTransaction={dismissTransaction} splitTransaction={splitTransaction} focusTarget={focusTarget} onFocusHandled={() => setFocusTarget(null)} />}
        </React.Suspense>
      </main>

      <nav className="tabs">
        <>
          {/* The crew see the two things they open the app to do, and nothing
              else, while Tools and Inventory are still being set up. Both are
              meant to come back: take the tab out of CREW_HIDDEN_TABS and the
              crew have it again, with no other change needed. */}
          {((canManage(currentUser.role) || state.loadIns.some((loadIn) => loadIn.assignedTo === currentUser.id)
            ? (["home", "loadin", "log", "trucks", "tasks", "tools", "inventory"] as Tab[])
            : (["home", "log", "trucks", "tasks", "tools", "inventory"] as Tab[]))
            .filter((item) => canManage(currentUser.role) || !CREW_HIDDEN_TABS.includes(item))).map((item) => (
            <button key={item} className={tab === item ? "on" : ""} onClick={() => setTab(item)}>
              <NavIcon tab={item} />
              {item === "inventory" ? "Inventory" : item === "log" ? "Daily Log" : item === "loadin" ? "Load-In" : item[0].toUpperCase() + item.slice(1)}
            </button>
          ))}
          {canSeeEverything(currentUser.role) && (
            <button className={tab === "cfo" ? "on" : ""} onClick={() => setTab("cfo")}>
              <NavIcon tab={"cfo"} />
              Reports
            </button>
          )}
          <button className={tab === "jobs" ? "on" : ""} onClick={() => setTab("jobs")}>
            <NavIcon tab={"jobs"} />
            Jobs
          </button>
          {canAdmin(currentUser.role) && (
            <button className={tab === "admin" ? "on" : ""} onClick={() => setTab("admin")}>
              <NavIcon tab={"admin"} />
              Admin
            </button>
          )}
        </>
      </nav>
      {primaryActionLabel && <div className="bottom-bar">
        <button className="fab btn good" onClick={handlePrimaryAction}>{primaryActionLabel}</button>
      </div>}
      {sheet && <BottomSheet title={sheet.title} onClose={() => setSheet(null)}>{sheet.content}</BottomSheet>}
      <ToastHost />
      {confetti && <Confetti />}
      {graphModal && <GraphModal type={graphModal} state={state} showMoney={canSeePrices(currentUser.role)} onClose={() => setGraphModal(null)} />}
      {showAppearance && (
        <BottomSheet title="Appearance" onClose={() => setShowAppearance(false)}>
          <AppearanceSheet
            currentTheme={currentTheme}
            uiStyle={uiStyle}
            onThemeChange={(t) => { setCurrentTheme(t); applyTheme(t); saveTheme(t); }}
            onUIStyleChange={handleUIStyleChange}
            onClose={() => setShowAppearance(false)}
          />
        </BottomSheet>
      )}
    </div>
  );
}

/**
 * "Where is Log Out?" - it was the avatar chip, unlabelled, and it signed you
 * straight out on the first tap. Now that chip opens this, so the way out is
 * named and nobody loses a half-filled daily log by tapping their own initials.
 */
function AccountSheet({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  return <div>
    <div className="line-item">
      <div className="mid">
        <b>{user.name}</b>
        <div className="tiny muted">{user.email} &middot; {user.role}</div>
      </div>
    </div>
    <button className="btn line block" onClick={onSignOut}>Log out</button>
    <p className="tiny muted">Logging out here does not sign you out of Crew+ or SOP+.</p>
  </div>;
}

function TabSkeleton() { return <section className="card tab-skeleton" aria-label="Loading section"><i /><i /><i /></section>; }

function LoginScreen() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    const email = loginEmailFor(username);
    if (!email || !password) {
      setError("Enter your username and password.");
      return;
    }
    const { error: signInError } = await supabase!.auth.signInWithPassword({ email, password });
    // "Invalid login credentials" is all the server says, and it covers a
    // wrong username, a wrong password and a stray pasted space equally.
    if (signInError) {
      setError(/invalid login credentials/i.test(signInError.message)
        ? "That username and password did not match. Check the sheet, and watch for an extra space if you pasted it."
        : signInError.message);
    }
  };
  return <div className="app auth"><header className="top"><div className="brandrow"><div className="brand"><span className="logo"><svg viewBox="0 0 24 24" fill="none"><defs><linearGradient id="dl2" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#00d4ff"/><stop offset="100%" stopColor="#0099cc"/></linearGradient></defs><path d="M12 2.5c3.5 4.2 6 7.4 6 10.6a6 6 0 1 1-12 0c0-3.2 2.5-6.4 6-10.6Z" fill="url(#dl2)" /><path d="M9.5 13.5a2.5 2.5 0 0 0 2.5 2.5" stroke="#060d1a" strokeWidth="1.8" strokeLinecap="round" /></svg></span>Van Isle Water Proofing+<small>Warehouse & Crew Ops</small></div></div><div className="htitle">Sign in</div><div className="hsub">Use the username from your credentials sheet.</div></header><main><form className="card" onSubmit={submit}><label className="fld">Username</label><input className="in" type="text" inputMode="text" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="e.g. jrogers" value={username} onChange={(event) => setUsername(event.target.value)} /><PasswordField label="Password" autoComplete="current-password" value={password} onChange={setPassword} /><button className="btn primary block">Sign in</button>{error && <p className="tiny error">{error}</p>}</form></main></div>;
}

/**
 * "Set your own password", shown once, before anything else.
 *
 * Every crew account shared `waterproof_it` and every admin account shared
 * `waterproof_admin` - confirmed on 30 November by signing in to three
 * different crew accounts with the same one. While that is true, every record
 * the apps keep names an account rather than a person, so the points are not
 * an individual record and "edit your own log" is not really a rule.
 *
 * The old password is asked for as well. Supabase does not require it to set
 * a new one, but without it anyone who picked up an unlocked phone could
 * quietly take the account over, and the whole exercise is about knowing who
 * is who.
 */
/**
 * A password box you can look at.
 *
 * Tara, 2 December 2026: "Passwords - need to be able to see what we're typing
 * in." Asked for against the set-your-own-password screen, and it applies just
 * as much to signing in: this is a crew typing on a phone, outdoors, often with
 * gloves on, and a password box that shows nothing but dots is how people get
 * locked out of a tool they need to do the day's work.
 *
 * The three overrides on the input are not decoration. The moment the type
 * flips to "text", a phone keyboard treats it like ordinary prose and will
 * helpfully capitalise the first letter and autocorrect the rest - so revealing
 * the password could silently change it, and the person would be locked out
 * tomorrow by a capital they never typed. They are set on both states so that
 * toggling cannot alter what is in the box.
 */
export function PasswordField({ label, value, onChange, autoComplete }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
}) {
  const [shown, setShown] = useState(false);
  const inputId = React.useId();
  return <>
    <div className="fld-reveal">
      <label className="fld" htmlFor={inputId}>{label}</label>
      <button
        type="button"
        className="link"
        aria-pressed={shown}
        aria-controls={inputId}
        onClick={() => setShown((value) => !value)}
      >{shown ? "Hide" : "Show"}</button>
    </div>
    <input
      id={inputId}
      className="in"
      type={shown ? "text" : "password"}
      autoComplete={autoComplete}
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  </>;
}

export function SetYourPasswordScreen({ userId, onDone }: { userId: string; onDone: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    const problem = passwordProblem(next, confirm);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      const email = supabase ? (await supabase.auth.getUser()).data.user?.email ?? "" : "";
      // Proves whoever is holding the phone is the person who signed in.
      const { error: checkError } = await supabase!.auth.signInWithPassword({ email, password: current });
      if (checkError) {
        setError("That is not the password you signed in with.");
        return;
      }
      const { error: setError_ } = await supabase!.auth.updateUser({ password: next });
      if (setError_) {
        setError(setError_.message);
        return;
      }
      // Only now, and the database checks that a password really did change
      // before it will let this through.
      const { error: flagError } = await supabase!.from("profiles").update({ must_change_password: false }).eq("id", userId);
      if (flagError) {
        setError("Your new password is saved, but we could not tick you off the list. Tell Tara, and sign in with the new one.");
        return;
      }
      onDone();
    } catch (err) {
      setError((err as Error).message || "That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return <div className="app auth"><header className="top">
    <div className="htitle">Set your own password</div>
    <div className="hsub">Everyone has been sharing one password. Pick your own so the app can tell who did what.</div>
  </header><main><form className="card" onSubmit={submit}>
    <PasswordField label="The password you just used" autoComplete="current-password" value={current} onChange={setCurrent} />
    <PasswordField label="Your new password" autoComplete="new-password" value={next} onChange={setNext} />
    <PasswordField label="Type it again" autoComplete="new-password" value={confirm} onChange={setConfirm} />
    <p className="tiny muted">At least 8 characters. Do not use the one from the sheet. Nobody else needs to know it - not the office, not the person next to you.</p>
    <button className="btn primary block" disabled={busy}>{busy ? "Saving..." : "Save and carry on"}</button>
    {error && <p className="tiny error">{error}</p>}
    <button type="button" className="btn line block" onClick={() => { void supabase?.auth.signOut(); }}>Sign out instead</button>
  </form></main></div>;
}

function ShellMessage({ title, detail }: { title: string; detail: string }) {
  const loading = title.startsWith("Loading");
  return <div className="app auth loading-screen"><section className="card"><div className="brand loading-brand"><span className={`logo ${loading ? "loading-mark" : ""}`} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M12 2.5c3.5 4.2 6 7.4 6 10.6a6 6 0 1 1-12 0c0-3.2 2.5-6.4 6-10.6Z" fill="currentColor" /></svg></span><div><h1>{title}</h1><p>{detail}</p></div></div>{loading && <div className="loading-line" aria-hidden="true"><i /></div>}</section></div>;
}

/**
 * The jobs each role actually opens the app to do.
 *
 * Every role used to land on the same warehouse dashboard - SKUs tracked,
 * reorder lists, price changes, suite-wide recent activity. For a crew member
 * standing on a site with a phone, none of that is their job, and the one
 * thing that is - filing the daily log - was four cards down. V20.5 onwards
 * asked for shortcuts instead; this is them.
 */
function Shortcuts({ items }: { items: { label: string; hint: string; go: () => void }[] }) {
  return <section className="card" aria-label="Shortcuts">
    <div className="attention-rows shortcut-rows">
      {items.map((item) => (
        <button key={item.label} onClick={item.go}>
          <span><b>{item.label}</b><span className="tiny muted shortcut-hint">{item.hint}</span></span>
          <span aria-hidden="true">→</span>
        </button>
      ))}
    </div>
  </section>;
}

function Home({ state, role, userId, setTab, goToFocus, openGraph, toggleLoadInItem, completeLoadIn }: { state: AppState; role: Role; userId: string; setTab: (tab: Tab) => void; goToFocus: (tab: Tab, focus: string) => void; openGraph: (t: GraphType) => void; toggleLoadInItem: (itemId: string, done: boolean) => void; completeLoadIn: (loadIn: ProjectLoadIn) => void }) {
  const trackedMaterials = state.materials.filter((material) => material.strictTracking !== false);
  const lows = trackedMaterials.filter((material) => stockStatus(material).key !== "good");
  const today = todayKey();
  const usedToday = state.transactions.filter((tx) => tx.ts.slice(0, 10) === today && ["use", "deliver"].includes(tx.type)).reduce((sum, tx) => sum + tx.qty, 0);
  const losses = state.transactions.filter((tx) => tx.type === "loss" && Date.now() - new Date(tx.ts).getTime() < 30 * 86400000).reduce((sum, tx) => sum + tx.qty * (state.materials.find((material) => material.id === tx.materialId)?.cost ?? 0), 0);
  const progress = dailyProgress(state.truckTasks, state.taskCompletions, userId);
  const toolsOut = state.tools.filter((tool) => tool.status === "out").length;
  const chargeDue = state.tools.filter((tool) => tool.battery && batteryState(tool.lastCharged).key === "bad").length;
  const priceChanges = priceChangeMaterials(state.materials);
  const maintenance = state.maintenanceRequests.filter((request) => request.status === "open").length;
  const incompleteTasks = Math.max(0, progress.total - progress.done);
  const needsReviewCount = state.transactions.filter((tx) => tx.needsReview && !tx.reviewDismissedAt).length;
  // Today's and tomorrow's, so a list sent at 5pm is visible that evening as
  // well as the next morning. Finished ones drop off.
  const loadInWindow = [todayKey(), addDays(todayKey(), 1)];
  const myLoadIns = state.loadIns.filter((loadIn) =>
    loadIn.assignedTo === userId && !loadIn.completedAt && loadInWindow.includes(loadIn.loadInDate));
  // Work that was assigned and did not happen. It leads the strip because a
  // missed load-in is the only item here that somebody is already late for.
  const missed = overdueWork(state);
  const attention = [{ count: missed.loadIns.length, label: "Load-ins not completed on time", tab: "loadin" as Tab }, { count: missed.maintenance.length, label: "Maintenance past its deadline", tab: "trucks" as Tab, focus: "maintenance" }, { count: maintenance, label: "Open maintenance requests", tab: "trucks" as Tab, focus: "maintenance" }, { count: incompleteTasks, label: "Truck tasks remaining today", tab: "tasks" as Tab, focus: "tasks" }, { count: lows.length, label: "Items below reorder threshold", tab: "inventory" as Tab, focus: "low-stock" }, ...(canSeeEverything(role) ? [{ count: needsReviewCount, label: "Inventory Log \u2014 Needs Review", tab: "cfo" as Tab, focus: "needs-review" }] : [])].filter((item) => item.count > 0);

  // Crew: the four things they open the app to do, and nothing about stock
  // levels or prices. Reorder thresholds and price changes are not their call,
  // and burying "add a daily log" under them is why it got missed.
  // Crew only. Finance is redirected to Reports before Home ever renders, but
  // naming the role here means this does not quietly become their landing page
  // if that redirect is ever changed.
  if (role === "crew") {
    const mine = state.dailyLogs.filter((log) => log.submittedByUserId === userId).slice(0, 3);
    return <>
      {myLoadIns.map((loadIn) => <LoadInChecklist
        key={loadIn.id}
        state={state}
        loadIn={loadIn}
        items={state.loadInItems.filter((item) => item.loadInId === loadIn.id)}
        media={state.loadInMedia.filter((item) => item.loadInId === loadIn.id)}
        onToggle={toggleLoadInItem}
        onComplete={completeLoadIn}
      />)}
      {incompleteTasks > 0 && <section className="attention-strip" aria-label="Needs attention">
        <div className="attention-title"><span aria-hidden="true">!</span><b>Needs attention</b></div>
        <div className="attention-rows"><button onClick={() => goToFocus("tasks", "tasks")}>
          <span>Your tasks remaining today</span><b>{incompleteTasks}</b><span aria-hidden="true">→</span>
        </button></div>
      </section>}
      <Shortcuts items={[
        { label: "Add a daily log", hint: "Work done, materials used, photos", go: () => setTab("log") },
        { label: "Gas station check", hint: "Fuel, odometer and receipt", go: () => setTab("trucks") },
        
        { label: "Jobs", hint: "Site details, plans and documents", go: () => setTab("jobs") },
      ]} />
      <div className="banner"><b>{progress.pct === 100 ? "Daily tasks complete" : "Today's tasks"}</b><span>{progress.done}/{progress.total} complete today.</span></div>
      <section className="card card-interactive"><div className="sec-h"><h2>Today's truck tasks</h2><button className="link" onClick={() => setTab("tasks")}>Open</button></div><ProgressRing pct={progress.pct} /></section>
      <section className="card"><div className="sec-h"><div><h2>Your recent daily logs</h2><p className="tiny muted">The last three you sent</p></div><button className="link" onClick={() => setTab("log")}>View all →</button></div>{mine.length ? mine.map((log) => <div className="line-item" key={log.id}><div className="mid"><b>{siteName(state, log.siteId)}</b><div className="tiny muted">{formatDate(log.date)} · {serviceName(state, log.serviceId)}</div></div></div>) : <div className="empty-state"><span className="empty-icon">📋</span><div className="empty-msg">No daily logs from you yet</div></div>}</section>
    </>;
  }

  return <>
    {myLoadIns.map((loadIn) => <LoadInChecklist
      key={loadIn.id}
      state={state}
      loadIn={loadIn}
      items={state.loadInItems.filter((item) => item.loadInId === loadIn.id)}
      media={state.loadInMedia.filter((item) => item.loadInId === loadIn.id)}
      onToggle={toggleLoadInItem}
      onComplete={completeLoadIn}
    />)}
    {attention.length > 0 && <section className="attention-strip" aria-label="Needs attention"><div className="attention-title"><span aria-hidden="true">!</span><b>Needs attention</b></div><div className="attention-rows">{attention.map((item) => <button key={item.label} onClick={() => item.focus ? goToFocus(item.tab, item.focus) : setTab(item.tab)}><span>{item.label}</span><b>{item.count}</b><span aria-hidden="true">→</span></button>)}</div></section>}
    <Shortcuts items={[
      { label: "Assign project load-in", hint: "Pick the crew member, job and list", go: () => setTab("loadin") },
      { label: "Jobs", hint: `${state.sites.length} job sites`, go: () => setTab("jobs") },
      { label: "Check daily logs", hint: "Everything the crew has filed", go: () => goToFocus("log", "daily-log-history") },
      { label: "Inventory Log \u2014 Needs Review", hint: needsReviewCount ? `${needsReviewCount} waiting on you` : "Nothing waiting", go: () => goToFocus("cfo", "needs-review") },
    ]} />
    <div className="banner"><b>{progress.pct === 100 ? "Daily tasks complete" : "Crew-first workflow"}</b><span>{progress.done}/{progress.total} daily tasks complete today.</span></div>
    <div className="kpis">
      <Kpi label="SKUs tracked"  value={trackedMaterials.length}  sub={`${state.materials.length - trackedMaterials.length} reference only`} onClick={() => openGraph("inventory_stock")} />
      <Kpi label="Need reorder"  value={lows.length}             sub={lows.length ? "below threshold" : "all stocked"} alert={lows.length > 0} onClick={() => openGraph("reorder_alert")} />
      <Kpi label="Units out today" value={usedToday}             sub="used + delivered" onClick={() => openGraph("activity_trend")} />
      {canManage(role) && <Kpi label="Losses (30d)"  value={money(losses)}           sub="damaged / spilled" alert={losses > 0} onClick={() => openGraph("losses_30d")} />}
    </div>
    <section className="card card-interactive"><div className="sec-h"><h2>Reorder now</h2><button className="link" onClick={() => setTab("inventory")}>Open</button></div>{lows.slice(0, 5).map((material) => <MaterialMini key={material.id} material={material} />)}{lows.length === 0 && <div className="empty-state"><span className="empty-icon">✓</span><div className="empty-msg">All materials above reorder threshold</div></div>}</section>
    <section className="card card-interactive" onClick={() => openGraph("tools_status")}><div className="sec-h"><h2>Tools & equipment</h2><button className="link" onClick={(e) => { e.stopPropagation(); setTab("tools"); }}>Manage</button></div><div className="kpis compact"><Kpi label="Checked out" value={toolsOut} sub={`of ${state.tools.length}`} /><Kpi label="Charge due" value={chargeDue} sub="cordless batteries" alert={chargeDue > 0} /></div></section>
    {/* Prices are hidden from crew on Inventory and Tremco via MaterialRow's
        showPrice gate, but this card printed "$was to $now" for every flagged
        material to everyone. It reads as empty today only because nothing is
        flagged yet; the first CSV import that changes a cost would have shown
        crew the price list on the home screen. */}
    {canManage(role) && <section className="card"><div className="sec-h"><h2>Price changes</h2><button className="link" onClick={() => goToFocus("admin", "csv")}>Report</button></div>{priceChanges.slice(0, 4).map((material) => <div className="line-item" key={material.id}><b>{material.name}</b><span className={`pill ${material.cost > (material.previousCost ?? material.cost) ? "warn" : "good"}`}>{money(material.previousCost ?? 0)} to {money(material.cost)}</span></div>)}{priceChanges.length === 0 && <div className="empty-state"><span className="empty-icon">OK</span><div className="empty-msg">No material price changes flagged</div></div>}</section>}
    <section className="card card-interactive"><div className="sec-h"><h2>Today's truck tasks</h2><button className="link" onClick={() => setTab("tasks")}>Open</button></div><ProgressRing pct={progress.pct} /></section>
    <section className="card card-interactive" onClick={() => openGraph("activity_trend")}><div className="sec-h"><div><h2>Recent activity</h2><p className="tiny muted">Last 6 only — full history is in Reports</p></div><button className="link" onClick={(e) => { e.stopPropagation(); setTab("cfo"); }}>View all →</button></div>{state.transactions.slice(0, 6).map((tx) => <Activity key={tx.id} state={state} tx={tx} />)}{state.transactions.length === 0 && <div className="empty-state"><span className="empty-icon">📋</span><div className="empty-msg">No activity logged yet</div></div>}</section>
  </>;
}

export function BulkToolSheet({ state, userId, saveTool }: { state: AppState; userId: string; saveTool: (tool: ToolItem, message?: string) => void }) {
  const jobs = unarchivedJobs(state.sites);
  const [siteId, setSiteId] = useState(jobs[0]?.id ?? "");
  const [serviceId, setServiceId] = useState<ServiceId>("wp");
  const tools = state.tools.filter((tool) => tool.serviceId === serviceId || tool.serviceId === "veh");
  const checkout = (tool: ToolItem) => saveTool({ ...tool, status: "out", outBy: userId, outJob: siteId, outService: serviceId, outTs: new Date().toISOString() }, "Checked out");
  const checkin = (tool: ToolItem) => saveTool({ ...tool, status: "in", outBy: undefined, outJob: undefined, outService: undefined, outTs: undefined }, "Checked in");
  return <div><label className="fld">Job</label><select className="in" value={siteId} onChange={(event) => setSiteId(event.target.value)}>{jobs.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}</select><label className="fld">Service</label><select className="in" value={serviceId} onChange={(event) => setServiceId(event.target.value as ServiceId)}>{state.services.filter((service) => service.id !== "veh").map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}</select><section className="card compact-card">{tools.map((tool) => <div className="tool-row" key={tool.id}><div><b>{tool.name}</b><div className="tiny muted">{tool.status === "out" ? `${userName(state, tool.outBy)} - ${siteName(state, tool.outJob)}` : "Available in warehouse"}</div></div><button className={`btn sm ${tool.status === "out" ? "line" : "primary"}`} disabled={!siteId && tool.status === "in"} onClick={() => tool.status === "out" ? checkin(tool) : checkout(tool)}>{tool.status === "out" ? "Check in" : "Check out"}</button></div>)}</section></div>;
}

export function Kpi({ label, value, sub, alert, onClick }: { label: string; value: string | number; sub: string; alert?: boolean; onClick?: () => void }) {
  return <div className={`kpi ${alert ? "alert" : ""} ${onClick ? "kpi-clickable" : ""}`} onClick={onClick} role={onClick ? "button" : undefined} tabIndex={onClick ? 0 : undefined} onKeyDown={onClick ? (e) => e.key === "Enter" && onClick() : undefined}><div className="k-lab"><span className="dot" />{label}</div><div className="k-val">{value}</div><div className="k-sub">{sub}{onClick && <span className="kpi-hint">View chart →</span>}</div></div>;
}

function MaterialMini({ material }: { material: Material }) {
  const need = Math.max(0, material.reorderPoint - material.qty + material.reorderPoint * 0.2);
  return <div className="line-item"><b>{material.name}</b><span className="tiny muted">need {formatQty(need, material.step)} {material.unit}</span></div>;
}

function formatQty(value: number, step: Material["step"]) {
  return value.toFixed(step === 0.25 ? 2 : step === 0.5 ? 1 : 0).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
}

export function ProgressRing({ pct }: { pct: number }) {
  return <div className="ring-wrap"><div className="ring" style={{ "--p": pct } as React.CSSProperties}><b>{pct}%</b></div><div><b>{pct === 100 ? "Points secured" : "Keep moving"}</b><div className="tiny muted">100% daily completion awards +25 points.</div></div></div>;
}

function Activity({ state, tx }: { state: AppState; tx: Transaction }) {
  const material = state.materials.find((item) => item.id === tx.materialId);
  return <div className="act"><div className="ai">{tx.type.slice(0, 2).toUpperCase()}</div><div className="atxt">{tx.needsReview ? <><b>{tx.type}</b> {tx.rawQtyText ?? ""} {tx.rawUnitText ?? ""} {tx.rawItemText} <span className="pill warn">Needs review</span></> : <><b>{tx.type}</b> {tx.qty} {material?.unit} {material?.name}</>}<div className="tiny muted">{userName(state, tx.userId)} · {siteName(state, tx.siteId)}</div></div><div className="atime">{formatDate(tx.ts)}</div></div>;
}

function BottomSheet({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return <><div className="sheet-bg open" onClick={onClose} /><div className="sheet open"><div className="grip" /><div className="sh-head"><h3>{title}</h3><button className="x" onClick={onClose}>x</button></div><div className="sh-body">{children}</div></div></>;
}

function UserSheet({ state, switchUser }: { state: AppState; switchUser: (id: string) => void }) {
  return <div>{state.users.map((user) => <button className="line-item user-choice" key={user.id} onClick={() => switchUser(user.id)}><span className="av-lg" style={{ background: user.color }}>{initials(user.name)}</span><b>{user.name}</b><span className="pill neu">{user.role}</span></button>)}</div>;
}

export function Pill({ tone, children }: { tone: "good" | "warn" | "bad" | "neu"; children: React.ReactNode }) {
  return <span className={`pill ${tone}`}>{children}</span>;
}

function Confetti() {
  return <div className="confetti">{Array.from({ length: 36 }).map((_, index) => <i key={index} style={{ left: `${(index * 29) % 100}%`, background: ["#12b3a6", "#0b6ea8", "#c9820a", "#6b57d4"][index % 4], animationDuration: `${900 + index * 18}ms` }} />)}</div>;
}

// ── Appearance sheet: tabbed Theme + UI Style ─────────────
function AppearanceSheet({ currentTheme, uiStyle, onThemeChange, onUIStyleChange, onClose }: {
  currentTheme: Theme;
  uiStyle: UIStyle;
  onThemeChange: (t: Theme) => void;
  onUIStyleChange: (s: UIStyle) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = React.useState<'theme' | 'style'>('theme');
  return (
    <div className="appearance-sheet">
      <div className="appearance-tabs">
        <button className={tab === 'theme' ? 'on' : ''} onClick={() => setTab('theme')}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="16" height="16"><circle cx="12" cy="12" r="3"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/></svg>
          Colors
        </button>
        <button className={tab === 'style' ? 'on' : ''} onClick={() => setTab('style')}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="16" height="16"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>
          UI Style
        </button>
      </div>
      <div className="appearance-body">
        {tab === 'theme' && (
          <ThemeEditor
            currentTheme={currentTheme}
            onThemeChange={onThemeChange}
            onClose={onClose}
          />
        )}
        {tab === 'style' && (
          <UIStyleEditor
            value={uiStyle}
            onChange={onUIStyleChange}
            onClose={onClose}
          />
        )}
      </div>
    </div>
  );
}

function NavIcon({ tab }: { tab: Tab | "admin" }) {
  const icons: Record<Tab | "admin", React.ReactNode> = {
    home: <svg viewBox="0 0 24 24"><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V21h14V9.5" /></svg>,
    inventory: <svg viewBox="0 0 24 24"><path d="M3 7l9-4 9 4-9 4-9-4Z" /><path d="M3 7v10l9 4 9-4V7" /><path d="M12 11v10" /></svg>,
    tools: <svg viewBox="0 0 24 24"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4l-6 6a1.5 1.5 0 0 0 2 2l6-6a4 4 0 0 0 5.4-5.4l-2.3 2.3-2-2 2.3-2.3Z" /></svg>,
    trucks: <svg viewBox="0 0 24 24"><path d="M3 6h11v9H3z" /><path d="M14 9h4l3 3v3h-7z" /><circle cx="7" cy="18" r="1.6" /><circle cx="17" cy="18" r="1.6" /></svg>,
    tasks: <svg viewBox="0 0 24 24"><path d="M9 11l2 2 4-4" /><path d="M5 4h14v17H5z" /><path d="M9 16h6" /></svg>,
    crew: <svg viewBox="0 0 24 24"><path d="M8 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" /><path d="M2 21a6 6 0 0 1 12 0" /><path d="M16 4a4 4 0 0 1 0 8M22 21a6 6 0 0 0-6-6" /></svg>,
    log: <svg viewBox="0 0 24 24"><path d="M6 3h9l3 3v15H6z" /><path d="M14 3v4h4" /><path d="M9 13h6M9 17h6M9 9h2" /></svg>,
    loadin: <svg viewBox="0 0 24 24"><path d="M4 7h16v12H4z" /><path d="M4 11h16" /><path d="M9 3v4M15 3v4" /><path d="M8 15h3" /></svg>,
    tremco: <svg viewBox="0 0 24 24"><path d="M12 2.5c3.5 4.2 6 7.4 6 10.6a6 6 0 1 1-12 0c0-3.2 2.5-6.4 6-10.6Z" /></svg>,
    jobs: <svg viewBox="0 0 24 24"><path d="M3 8h18v11H3z" /><path d="M8 8V6a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><path d="M3 13h18" /></svg>,
    admin: <svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"/><path d="M18 2l1.5 1.5M18 7l1.5-1.5M13 2l-1.5 1.5M13 7l-1.5-1.5"/></svg>,
    cfo: <svg viewBox="0 0 24 24"><path d="M4 19h16" /><path d="M6 19V9l4-3 4 3v10" /><path d="M14 19v-6l4-2v8" /></svg>,
  };
  return <span className="nav-svg">{icons[tab]}</span>;
}

export function initials(name: string) {
  return name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
}

export function userName(state: AppState, idValue?: string) {
  return state.users.find((user) => user.id === idValue)?.name ?? "Unassigned";
}

export function siteName(state: AppState, idValue?: string) {
  return state.sites.find((site) => site.id === idValue)?.name ?? "No site";
}

export function serviceName(state: AppState, idValue?: ServiceId) {
  return state.services.find((service) => service.id === idValue)?.name ?? "Service";
}

function upsertStreak(streaks: AppState["streaks"], streak: AppState["streaks"][number]) {
  return streaks.some((row) => row.userId === streak.userId) ? streaks.map((row) => row.userId === streak.userId ? streak : row) : [...streaks, streak];
}

