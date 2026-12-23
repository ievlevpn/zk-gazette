// Gazette — Modular daily e-ink newspaper plugin for zotero-for-kindle.
//
// Features:
//   - Continuous full-issue reading (`Read Full Issue ›`): compiles the entire edition into one
//     typeset e-ink newspaper opened in the native reader (with Contents drawer, remembered place,
//     and optional highlight saving to Zotero)
//   - Broadsheet Front Page with modular widgets (`weather`, `agenda`, `listings`, `facts`, `note`,
//     `quote`, `custom`) and server-editable declarative layouts
//   - Manual read tracking by default (`○ Mark read` / `✓ Read` toggle on every article; optional
//     auto-mark-on-open in Settings)
//   - Per-Gazette Issue Archive (`Issues ›`): automatically archives fetched/local issues in
//     `data/archive/` and also supports server-provided `archive` links and `data/editions/*.json`
//   - Multiple Gazettes (e.g. Light Reading, Math, Politics): configure 1 or more named editions
//     in Settings or `settings.json`, with a clean top switcher when 2+ are configured.

import { SAMPLE_EDITION } from "./sample";
import {
  annotationsToNoteHtml,
  articleDocTarget,
  articleFormatBadge,
  articleToHtml,
  editionToHtml,
  listingDocTarget,
  listingToHtml,
  parseEdition,
  resolveWidgets,
  widgetLabel,
  type GazetteArchiveLink,
  type GazetteArticle,
  type GazetteEdition,
  type GazetteListing,
  type GazetteNode,
  type GazetteTab,
  type GazetteWidget,
} from "./schema";

type SettingsGazetteInput = {
  id?: string;
  name: string;
  url?: string;
  localFile?: string;
  title?: string;
  tags?: string[];
  feedbackUrl?: string;
  feedbackToken?: string;
  [key: string]: zk.Json | undefined;
};

declare global {
  namespace zk {
    interface Settings {
      /** Optional HTTPS URL serving a Gazette Edition JSON document (single-gazette shorthand). */
      url?: string;
      /** Optional masthead override (defaults to the edition's title). */
      title?: string;
      /** Tags applied when explicitly saving an article to Zotero. */
      tags?: string[];
      /** "annotated" (default): ask Save/Discard on Back only when highlighted; "always": always ask. */
      savePrompt?: "annotated" | "always";
      /** true (default): mark articles read on open; false: mark read manually via ✓ Read toggle. */
      autoMarkRead?: boolean;
      /** false (default): keep classic masthead; true: show `Read Full Issue ›` button in masthead. */
      fullIssueButton?: boolean;
      /** false (default): hide ♡ Like button unless enabled or feedbackUrl is set. */
      likes?: boolean;
      /** Optional HTTPS endpoint where Gazette POSTs article like/unlike feedback JSON. */
      feedbackUrl?: string;
      /** Optional Bearer token sent in `Authorization: Bearer <token>` to feedbackUrl. */
      feedbackToken?: string;
      /** Optional list of multiple Gazettes (e.g. Light Reading, Math, Politics). */
      gazettes?: zk.Json[];
    }
  }
}

// ───────────────────────────── Persisted State & Prefs ─────────────────────────────

interface GazetteSubscription {
  id: string;
  name: string;
  url: string;
  localFile: string;
  titleOverride: string;
  tags: string[];
  feedbackUrl: string;
  feedbackToken: string;
}

interface Prefs {
  gazettes: GazetteSubscription[];
  activeGazetteId: string;
  /** Legacy mirrors of active gazette fields for backward compatibility. */
  url: string;
  titleOverride: string;
  tags: string[];
  savePrompt: "annotated" | "always";
  autoMarkRead: boolean;
  fullIssueButton: boolean;
  likesEnabled: boolean;
  /** Widget IDs the user chose to hide from the Front Page in Settings. */
  hiddenWidgets: string[];
}

interface LikedArticle {
  id: string;
  gazetteId: string;
  editionId: string;
  title: string;
  source?: string;
  author?: string;
  kicker?: string;
  url?: string;
  tags?: string[];
  likedAt: string;
}

interface FeedbackEvent {
  eventId: string;
  action: "like" | "unlike";
  at: string;
  gazetteId: string;
  editionId: string;
  article: {
    id: string;
    title: string;
    source?: string;
    author?: string;
    kicker?: string;
    url?: string;
    tags?: string[];
  };
}

interface ArchiveEntry {
  id: string;
  title: string;
  dateLine: string;
  number?: string;
  articleCount: number;
  fetchedAt: string;
  file: string;
}

interface GazetteRuntimeState {
  tab: string;
  fetchedAt: string | null;
  lastSeenEditionId: string | null;
  viewingArchiveId: string | null;
  archive: ArchiveEntry[];
}

interface State {
  /** Legacy single-gazette fields kept for transparent migration. */
  tab: string;
  filters: Record<string, string>;
  readIds: string[];
  savedIds: string[];
  cached: GazetteEdition | null;
  fetchedAt: string | null;
  lastSeenEditionId: string | null;
  /** Per-gazette runtime state (active tab, archive index, viewed back-issue). */
  byGazette: Record<string, GazetteRuntimeState>;
  /** Liked articles keyed by article.id (exported to data/likes.json and optionally POSTed). */
  likes: Record<string, LikedArticle>;
  /** Offline queue of like/unlike events waiting to be POSTed to feedbackUrl. */
  pendingFeedback: FeedbackEvent[];
  /** Rolling log of recent like/unlike events written to data/likes.json. */
  feedbackLog: FeedbackEvent[];
  lastFeedbackSyncAt: string | null;
}

const DEFAULT_RUNTIME: GazetteRuntimeState = {
  tab: "front",
  fetchedAt: null,
  lastSeenEditionId: null,
  viewingArchiveId: null,
  archive: [],
};

const DEFAULT_STATE: State = {
  tab: "front",
  filters: {},
  readIds: [],
  savedIds: [],
  cached: null,
  fetchedAt: null,
  lastSeenEditionId: null,
  byGazette: {},
  likes: {},
  pendingFeedback: [],
  feedbackLog: [],
  lastFeedbackSyncAt: null,
};

const MAX_ARCHIVE_PER_GAZETTE = 20;

function slugify(raw: string, fallback = "gazette"): string {
  const s = String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return s || fallback;
}

function normalizeSubscription(raw: Partial<GazetteSubscription> & { title?: string }, idx: number): GazetteSubscription {
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : idx === 0 ? "Default" : `Gazette ${idx + 1}`;
  const id = typeof raw.id === "string" && raw.id.trim() ? slugify(raw.id, `gaz-${idx + 1}`) : slugify(name, `gaz-${idx + 1}`);
  const url = typeof raw.url === "string" ? raw.url.trim() : "";
  const localFile = typeof raw.localFile === "string" ? raw.localFile.trim() : idx === 0 ? "edition.json" : "";
  const titleOverride =
    typeof raw.titleOverride === "string"
      ? raw.titleOverride.trim()
      : typeof raw.title === "string"
        ? raw.title.trim()
        : "";
  const tags = Array.isArray(raw.tags)
    ? raw.tags.map((t) => String(t).trim()).filter(Boolean)
    : ["gazette"];
  const feedbackUrl = typeof raw.feedbackUrl === "string" ? raw.feedbackUrl.trim() : "";
  const feedbackToken = typeof raw.feedbackToken === "string" ? raw.feedbackToken.trim() : "";
  return { id, name, url, localFile, titleOverride, tags: tags.length ? tags : ["gazette"], feedbackUrl, feedbackToken };
}

function dedupeSubscriptions(list: GazetteSubscription[]): GazetteSubscription[] {
  const seen = new Set<string>();
  const out: GazetteSubscription[] = [];
  for (const item of list) {
    let id = item.id;
    let n = 2;
    while (seen.has(id)) id = `${item.id}-${n++}`;
    seen.add(id);
    out.push({ ...item, id });
  }
  return out;
}

async function loadPrefs(): Promise<Prefs> {
  const stored = await zk.storage.get<Partial<Prefs>>("prefs");
  const fromSettings = zk.settings;
  let gazettes: GazetteSubscription[] = [];

  if (Array.isArray(stored?.gazettes) && stored.gazettes.length > 0) {
    gazettes = dedupeSubscriptions(stored.gazettes.map((g, i) => normalizeSubscription(g, i)));
  } else if (Array.isArray(fromSettings.gazettes) && fromSettings.gazettes.length > 0) {
    const rawList = fromSettings.gazettes.filter(
      (g): g is Record<string, zk.Json> => Boolean(g && typeof g === "object" && !Array.isArray(g)),
    );
    if (rawList.length > 0) {
      gazettes = dedupeSubscriptions(rawList.map((g, i) => normalizeSubscription(g as Partial<GazetteSubscription> & { title?: string }, i)));
    }
  }
  if (gazettes.length === 0) {
    const url = stored?.url ?? fromSettings.url ?? "";
    const titleOverride = stored?.titleOverride ?? fromSettings.title ?? "";
    const tags = stored?.tags ?? fromSettings.tags ?? ["gazette"];
    gazettes = [
      {
        id: "default",
        name: titleOverride.trim() || "Gazette",
        url: url.trim(),
        localFile: "edition.json",
        titleOverride: titleOverride.trim(),
        tags: tags.length ? tags : ["gazette"],
        feedbackUrl: (fromSettings.feedbackUrl ?? "").trim(),
        feedbackToken: (fromSettings.feedbackToken ?? "").trim(),
      },
    ];
  }

  const activeId =
    stored?.activeGazetteId && gazettes.some((g) => g.id === stored.activeGazetteId)
      ? stored.activeGazetteId
      : gazettes[0]!.id;
  const active = gazettes.find((g) => g.id === activeId) ?? gazettes[0]!;

  return {
    gazettes,
    activeGazetteId: active.id,
    url: active.url,
    titleOverride: active.titleOverride,
    tags: active.tags,
    savePrompt: stored?.savePrompt ?? fromSettings.savePrompt ?? "annotated",
    autoMarkRead: stored?.autoMarkRead ?? fromSettings.autoMarkRead ?? true,
    fullIssueButton: stored?.fullIssueButton ?? fromSettings.fullIssueButton ?? false,
    likesEnabled: stored?.likesEnabled ?? fromSettings.likes ?? false,
    hiddenWidgets: stored?.hiddenWidgets ?? [],
  };
}

function activeGazetteOf(prefs: Prefs): GazetteSubscription {
  return prefs.gazettes.find((g) => g.id === prefs.activeGazetteId) ?? prefs.gazettes[0]!;
}

async function savePrefs(change: (p: Prefs) => void): Promise<Prefs> {
  const current = await loadPrefs();
  change(current);
  current.gazettes = dedupeSubscriptions(current.gazettes);
  if (current.gazettes.length === 0) {
    current.gazettes = [
      {
        id: "default",
        name: "Gazette",
        url: "",
        localFile: "edition.json",
        titleOverride: "",
        tags: ["gazette"],
        feedbackUrl: "",
        feedbackToken: "",
      },
    ];
  }
  if (!current.gazettes.some((g) => g.id === current.activeGazetteId)) {
    current.activeGazetteId = current.gazettes[0]!.id;
  }
  const active = activeGazetteOf(current);
  current.url = active.url;
  current.titleOverride = active.titleOverride;
  current.tags = active.tags;
  await zk.storage.set("prefs", current);
  return current;
}

async function loadState(): Promise<State> {
  const saved = await zk.storage.get<Partial<State>>("state");
  return {
    ...DEFAULT_STATE,
    ...(saved ?? {}),
    filters: { ...(saved?.filters ?? {}) },
    readIds: [...(saved?.readIds ?? [])],
    savedIds: [...(saved?.savedIds ?? [])],
    byGazette: { ...(saved?.byGazette ?? {}) },
    likes: { ...(saved?.likes ?? {}) },
    pendingFeedback: [...(saved?.pendingFeedback ?? [])],
    feedbackLog: [...(saved?.feedbackLog ?? [])],
  };
}

function runtimeOf(state: State, gazId: string): GazetteRuntimeState {
  const existing = state.byGazette[gazId];
  if (existing) {
    return {
      ...DEFAULT_RUNTIME,
      ...existing,
      archive: Array.isArray(existing.archive) ? [...existing.archive] : [],
    };
  }
  if (gazId === "default") {
    return {
      ...DEFAULT_RUNTIME,
      tab: state.tab || "front",
      fetchedAt: state.fetchedAt,
      lastSeenEditionId: state.lastSeenEditionId,
    };
  }
  return { ...DEFAULT_RUNTIME, archive: [] };
}

async function patchState(fn: (s: State) => void): Promise<State> {
  const next = await zk.storage.update<State>("state", (old) => {
    const s: State = {
      ...DEFAULT_STATE,
      ...(old ?? {}),
      filters: { ...(old?.filters ?? {}) },
      readIds: [...(old?.readIds ?? [])],
      savedIds: [...(old?.savedIds ?? [])],
      byGazette: { ...(old?.byGazette ?? {}) },
      likes: { ...(old?.likes ?? {}) },
      pendingFeedback: [...(old?.pendingFeedback ?? [])],
      feedbackLog: [...(old?.feedbackLog ?? [])],
    };
    fn(s);
    s.readIds = s.readIds.slice(-1000);
    s.savedIds = s.savedIds.slice(-1000);
    s.pendingFeedback = s.pendingFeedback.slice(-500);
    s.feedbackLog = s.feedbackLog.slice(-500);
    const likeEntries = Object.values(s.likes);
    if (likeEntries.length > 500) {
      likeEntries.sort((a, b) => a.likedAt.localeCompare(b.likedAt));
      for (const drop of likeEntries.slice(0, likeEntries.length - 500)) delete s.likes[drop.id];
    }
    return s;
  });
  return next ?? DEFAULT_STATE;
}

function patchGazetteRuntime(s: State, gazId: string, fn: (rt: GazetteRuntimeState) => void): GazetteRuntimeState {
  const rt = runtimeOf(s, gazId);
  fn(rt);
  s.byGazette[gazId] = rt;
  if (gazId === "default") {
    s.tab = rt.tab;
    s.fetchedAt = rt.fetchedAt;
    s.lastSeenEditionId = rt.lastSeenEditionId;
  }
  return rt;
}

// ───────────────────────────── File Cache & Issue Archive ─────────────────────────────

function cachePath(gazId: string): string {
  return `cache/${slugify(gazId, "default")}.json`;
}

function archiveFilePath(gazId: string, editionId: string): string {
  return `archive/${slugify(gazId, "default")}/${slugify(editionId, "issue")}.json`;
}

function countArticles(ed: GazetteEdition): number {
  let n = 0;
  for (const t of ed.tabs) {
    if (t.kind === "articles") n += t.items.length;
  }
  return n;
}

async function readJsonEdition(path: string): Promise<GazetteEdition | null> {
  try {
    const text = await zk.files.read(path);
    if (!text) return null;
    return parseEdition(JSON.parse(text));
  } catch {
    return null;
  }
}

async function writeCacheEdition(gazId: string, ed: GazetteEdition): Promise<void> {
  try {
    await zk.files.write(cachePath(gazId), JSON.stringify(ed));
  } catch (err) {
    console.warn("gazette cache write failed:", String(err));
  }
}

async function archiveEdition(gazId: string, ed: GazetteEdition): Promise<void> {
  if (!ed.id || ed.id === SAMPLE_EDITION.id) return;
  const file = archiveFilePath(gazId, ed.id);
  try {
    await zk.files.write(file, JSON.stringify(ed));
  } catch (err) {
    console.warn("gazette archive write failed:", String(err));
    return;
  }
  const entry: ArchiveEntry = {
    id: ed.id,
    title: ed.title,
    dateLine: ed.dateLine,
    number: ed.number,
    articleCount: countArticles(ed),
    fetchedAt: new Date().toISOString(),
    file,
  };
  let evicted: string[] = [];
  await patchState((s) => {
    patchGazetteRuntime(s, gazId, (rt) => {
      const rest = rt.archive.filter((a) => a.id !== entry.id);
      const next = [entry, ...rest];
      if (next.length > MAX_ARCHIVE_PER_GAZETTE) {
        evicted = next.slice(MAX_ARCHIVE_PER_GAZETTE).map((a) => a.file);
        rt.archive = next.slice(0, MAX_ARCHIVE_PER_GAZETTE);
      } else {
        rt.archive = next;
      }
    });
  });
  for (const f of evicted) {
    if (f !== file) {
      try {
        await zk.files.remove(f);
      } catch {
        // ignore cleanup failure
      }
    }
  }
}

/** Reads local drop file for this Gazette (`edition.json` by default for the primary Gazette). */
async function readLocalEdition(gaz: GazetteSubscription): Promise<GazetteEdition | null> {
  const file = gaz.localFile.trim();
  if (!file) return null;
  return readJsonEdition(file);
}

/** Lists any manually dropped back-issues under `data/editions/*.json`. */
async function listLocalDropEditions(): Promise<{ file: string; edition: GazetteEdition }[]> {
  try {
    const names = (await zk.files.list("editions")).filter((n) => n.endsWith(".json")).sort().reverse();
    const out: { file: string; edition: GazetteEdition }[] = [];
    for (const name of names.slice(0, 20)) {
      const file = `editions/${name}`;
      const ed = await readJsonEdition(file);
      if (ed) out.push({ file, edition: ed });
    }
    return out;
  } catch {
    return [];
  }
}

interface ResolvedEdition {
  edition: GazetteEdition;
  latestEdition: GazetteEdition;
  source: "url" | "local" | "sample";
  viewingArchive: ArchiveEntry | null;
}

async function resolveEdition(state: State, prefs: Prefs, gaz = activeGazetteOf(prefs)): Promise<ResolvedEdition> {
  const applyTitle = (ed: GazetteEdition): GazetteEdition =>
    gaz.titleOverride.trim() ? { ...ed, title: gaz.titleOverride.trim() } : ed;

  const rt = runtimeOf(state, gaz.id);

  // Resolve latest edition for this Gazette: file cache -> legacy state.cached -> local file -> sample.
  let latest: GazetteEdition | null = null;
  let source: "url" | "local" | "sample" = "sample";

  const fileCached = await readJsonEdition(cachePath(gaz.id));
  const legacyCached = gaz.id === "default" ? state.cached : null;
  const cached = fileCached ?? legacyCached;

  if (cached && gaz.url.trim()) {
    latest = cached;
    source = "url";
  } else {
    const local = await readLocalEdition(gaz);
    if (local) {
      latest = local;
      source = "local";
    } else if (cached) {
      latest = cached;
      source = "url";
    } else {
      latest = SAMPLE_EDITION;
      source = "sample";
    }
  }

  // If the user is currently browsing a past archived issue, load it.
  if (rt.viewingArchiveId) {
    const entry = rt.archive.find((a) => a.id === rt.viewingArchiveId);
    if (entry) {
      const archived = await readJsonEdition(entry.file);
      if (archived) {
        return {
          edition: applyTitle(archived),
          latestEdition: applyTitle(latest),
          source,
          viewingArchive: entry,
        };
      }
    }
  }

  return {
    edition: applyTitle(latest),
    latestEdition: applyTitle(latest),
    source,
    viewingArchive: null,
  };
}

// ───────────────────────────── Edition Fetching ─────────────────────────────

const OPEN_REFRESH_MIN_AGE_MS = 5 * 60 * 1000;

async function fetchEdition(
  gaz: GazetteSubscription,
  timeout = 12000,
): Promise<{ edition: GazetteEdition; isNew: boolean }> {
  const clean = gaz.url.trim();
  if (!clean) throw new Error(`Set an Edition JSON URL for “${gaz.name}” in Settings first.`);
  const res = await zk.fetch(clean, { timeout });
  if (!res.ok) throw new Error(`HTTP ${res.status} from edition URL`);
  const parsed = parseEdition(await res.json());
  const prev = await readJsonEdition(cachePath(gaz.id));
  const isNew = prev?.id !== parsed.id;

  await writeCacheEdition(gaz.id, parsed);
  await archiveEdition(gaz.id, parsed);

  await patchState((s) => {
    // Clear legacy inline cache blob from storage once migrated to data/cache/
    if (gaz.id === "default") s.cached = null;
    patchGazetteRuntime(s, gaz.id, (rt) => {
      rt.fetchedAt = new Date().toISOString();
      rt.viewingArchiveId = null;
      if (rt.tab !== "front" && !parsed.tabs.some((t) => t.id === rt.tab)) rt.tab = "front";
    });
  });
  return { edition: parsed, isNew };
}

async function fetchAndArchiveBackIssue(gazId: string, link: GazetteArchiveLink): Promise<GazetteEdition> {
  const res = await zk.fetch(link.url, { timeout: 12000 });
  if (!res.ok) throw new Error(`HTTP ${res.status} loading back-issue`);
  const parsed = parseEdition(await res.json());
  await archiveEdition(gazId, parsed);
  return parsed;
}

// ───────────────────────────── Likes & Server Feedback Sync ─────────────────────────────

function effectiveFeedbackUrl(gaz: GazetteSubscription, ed?: GazetteEdition): string {
  return gaz.feedbackUrl.trim() || ed?.feedbackUrl?.trim() || "";
}

function showLikesFor(prefs: Prefs, gaz: GazetteSubscription, ed?: GazetteEdition): boolean {
  return prefs.likesEnabled || Boolean(effectiveFeedbackUrl(gaz, ed));
}

function showFullIssueFor(prefs: Prefs, ed?: GazetteEdition): boolean {
  return prefs.fullIssueButton || Boolean(ed?.fullIssue);
}

async function exportLikesFile(state: State): Promise<void> {
  const payload = {
    version: 1,
    updatedAt: new Date().toISOString(),
    likes: Object.values(state.likes).sort((a, b) => b.likedAt.localeCompare(a.likedAt)),
    events: state.feedbackLog,
  };
  try {
    await zk.files.write("likes.json", JSON.stringify(payload, null, 2));
  } catch (err) {
    console.warn("gazette likes.json export failed:", String(err));
  }
}

async function flushFeedback(
  gaz: GazetteSubscription,
  ed?: GazetteEdition,
  timeout = 6000,
): Promise<{ sent: number; ok: boolean; error?: string }> {
  const url = effectiveFeedbackUrl(gaz, ed);
  if (!url) return { sent: 0, ok: true };
  const state = await loadState();
  const batch = state.pendingFeedback.filter((ev) => ev.gazetteId === gaz.id);
  if (batch.length === 0) return { sent: 0, ok: true };

  const headers: Record<string, string> = { "content-type": "application/json" };
  if (gaz.feedbackToken.trim()) headers.authorization = `Bearer ${gaz.feedbackToken.trim()}`;

  const body = JSON.stringify({
    version: 1,
    gazetteId: gaz.id,
    gazetteName: gaz.name,
    sentAt: new Date().toISOString(),
    events: batch,
    likes: Object.values(state.likes)
      .filter((l) => l.gazetteId === gaz.id)
      .sort((a, b) => b.likedAt.localeCompare(a.likedAt)),
  });

  try {
    const res = await zk.fetch(url, { method: "POST", headers, body, timeout });
    if (!res.ok) return { sent: 0, ok: false, error: `HTTP ${res.status}` };
    const sentIds = new Set(batch.map((ev) => ev.eventId));
    await patchState((s) => {
      s.pendingFeedback = s.pendingFeedback.filter((ev) => !sentIds.has(ev.eventId));
      s.lastFeedbackSyncAt = new Date().toISOString();
    });
    return { sent: batch.length, ok: true };
  } catch (err) {
    return { sent: 0, ok: false, error: String(err) };
  }
}

async function toggleArticleLike(
  article: GazetteArticle,
  ed: GazetteEdition,
  gaz: GazetteSubscription,
): Promise<{ liked: boolean; synced: boolean }> {
  const now = new Date().toISOString();
  let liked = false;
  const event: FeedbackEvent = {
    eventId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    action: "like",
    at: now,
    gazetteId: gaz.id,
    editionId: ed.id,
    article: {
      id: article.id,
      title: article.title,
      source: article.source,
      author: article.author,
      kicker: article.kicker,
      url: article.url,
      tags: article.tags,
    },
  };
  const next = await patchState((s) => {
    if (s.likes[article.id]) {
      delete s.likes[article.id];
      liked = false;
      event.action = "unlike";
    } else {
      s.likes[article.id] = {
        id: article.id,
        gazetteId: gaz.id,
        editionId: ed.id,
        title: article.title,
        source: article.source,
        author: article.author,
        kicker: article.kicker,
        url: article.url,
        tags: article.tags,
        likedAt: now,
      };
      liked = true;
      event.action = "like";
    }
    s.feedbackLog.push(event);
    if (effectiveFeedbackUrl(gaz, ed)) s.pendingFeedback.push(event);
  });
  await exportLikesFile(next);
  let synced = false;
  if (effectiveFeedbackUrl(gaz, ed)) {
    const res = await flushFeedback(gaz, ed, 5000);
    synced = res.ok && res.sent > 0;
  }
  return { liked, synced };
}

// ───────────────────────────── Zotero Saving (Opt-In Only) ─────────────────────────────

function toCreator(name: string): zk.Creator {
  const trimmed = name.trim();
  const at = trimmed.lastIndexOf(" ");
  return at < 0
    ? { type: "author", name: trimmed }
    : { type: "author", first: trimmed.slice(0, at), last: trimmed.slice(at + 1) };
}

async function saveArticleToZotero(
  article: GazetteArticle,
  gaz: GazetteSubscription,
  annotations: zk.reader.PreviewAnnotation[] = [],
): Promise<string> {
  const tags = [...new Set([...gaz.tags, ...(article.tags ?? [])])].filter(Boolean);
  const fields: zk.ItemFields = {
    type: "webpage",
    title: article.title,
    creators: article.author ? [toCreator(article.author)] : undefined,
    date: article.date,
    url: article.url || article.pdfUrl,
    publication: article.source,
    abstract: article.summary,
  };
  const created = await zk.zotero.createItem(fields, { tags });
  if (annotations.length > 0) {
    await zk.zotero.addNote(created.key, annotationsToNoteHtml(annotations, `Highlights · ${article.title}`));
  }
  await patchState((s) => {
    if (!s.savedIds.includes(article.id)) s.savedIds.push(article.id);
  });
  return annotations.length > 0
    ? `Saved “${short(article.title)}” to Zotero with ${annotations.length} highlight${annotations.length === 1 ? "" : "s"}.`
    : `Saved “${short(article.title)}” to Zotero.`;
}

async function saveListingToZotero(
  listing: GazetteListing,
  gaz: GazetteSubscription,
  annotations: zk.reader.PreviewAnnotation[] = [],
): Promise<string> {
  const tags = [...new Set([...gaz.tags, listing.category?.toLowerCase() ?? ""])].filter(Boolean);
  const created = await zk.zotero.createItem(
    {
      type: "webpage",
      title: `${listing.venue} — ${listing.title}`,
      creators: listing.subtitle ? [toCreator(listing.subtitle)] : undefined,
      url: listing.url,
      abstract: [listing.when, listing.meta, listing.summary, listing.note].filter(Boolean).join(" · "),
    },
    { tags },
  );
  if (annotations.length > 0) {
    await zk.zotero.addNote(created.key, annotationsToNoteHtml(annotations, `Notes · ${listing.title}`));
  }
  await patchState((s) => {
    if (!s.savedIds.includes(listing.id)) s.savedIds.push(listing.id);
  });
  return annotations.length > 0
    ? `Saved “${short(listing.title)}” to Zotero with ${annotations.length} highlight${annotations.length === 1 ? "" : "s"}.`
    : `Saved “${short(listing.title)}” to Zotero.`;
}

async function saveIssueHighlightsToZotero(
  ed: GazetteEdition,
  gaz: GazetteSubscription,
  annotations: zk.reader.PreviewAnnotation[],
): Promise<string> {
  const tags = [...new Set([...gaz.tags])].filter(Boolean);
  const title = `${ed.title} — ${ed.dateLine}`;
  const created = await zk.zotero.createItem(
    {
      type: "webpage",
      title,
      date: ed.dateLine,
      url: gaz.url || undefined,
      publication: ed.title,
      abstract: ed.subtitle,
    },
    { tags },
  );
  if (annotations.length > 0) {
    await zk.zotero.addNote(created.key, annotationsToNoteHtml(annotations, `Highlights · ${title}`));
  }
  return annotations.length > 0
    ? `Saved ${annotations.length} highlight${annotations.length === 1 ? "" : "s"} from “${short(ed.title)}” to Zotero.`
    : `Saved “${short(title)}” to Zotero.`;
}

function short(s: string, max = 46): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

// ───────────────────────────── UI Primitives & Broadsheet Pieces ─────────────────────────────

type Block = zk.ui.Block;
type Child = zk.ui.Child;

const wideLayout = () => zk.display.width >= 1300 && zk.display.height >= 1500;
const compactWidth = () => zk.display.width < 1150;
const landscapeBroadsheet = () => zk.display.landscape && zk.display.width >= 1800;
const widgetPad = (): zk.ui.Gap => (compactWidth() || (wideLayout() && zk.display.width < 1500) ? "small" : "medium");
const label = (text: string) => zk.ui.text(text, { style: "label", caps: true });

function pill(text: string, width: zk.ui.Width = "auto", tone: "ink" | "light" = "ink"): Block {
  return zk.ui.box(
    zk.ui.text(`\u00A0${text}\u00A0`, {
      font: "sans",
      size: "xsmall",
      weight: "bold",
      caps: true,
      align: "center",
      lines: 1,
    }),
    {
      fill: tone,
      border: tone === "ink" ? "none" : "thin",
      pad: "xsmall",
      radius: "small",
      width,
    },
  );
}

function segmented(segments: { id: string; text: string }[], selected: string, prefix = "tab:"): Block {
  const tight = compactWidth() || (segments.length >= 4 && zk.display.width < 1500);
  return zk.ui.box(
    zk.ui.row(
      segments.map((s) =>
        zk.ui.box(
          zk.ui.text(s.text, {
            align: "center",
            font: "sans",
            size: tight ? "small" : "body",
            weight: "medium",
            lines: 1,
          }),
          {
            id: `${prefix}${s.id}`,
            pad: tight ? "xsmall" : "small",
            fill: s.id === selected ? "ink" : "none",
          },
        ),
      ),
      { gap: "none" },
    ),
    { border: "thin", radius: "small" },
  );
}

function gazetteSwitcher(prefs: Prefs): Child {
  if (prefs.gazettes.length <= 1) return null;
  if (prefs.gazettes.length <= 4) {
    return segmented(
      prefs.gazettes.map((g) => ({ id: g.id, text: g.name })),
      prefs.activeGazetteId,
      "gaz:",
    );
  }
  return zk.ui.chips({
    id: "gaz-chips",
    select: "one",
    chips: prefs.gazettes.map((g) => ({ id: g.id, title: g.name })),
    selected: [prefs.activeGazetteId],
  });
}

function masthead(
  ed: GazetteEdition,
  viewingArchive: ArchiveEntry | null,
  issueCount: number,
  showFullIssue: boolean,
): Block {
  const leftMeta = [ed.number, ed.city].filter(Boolean).join(" · ") || "DAILY EDITION";
  const subLine = [ed.dateLine, ed.subtitle].filter(Boolean).join("  ·  ");
  const showIssuesLink = issueCount > 1 || Boolean(viewingArchive);
  const showWeather = Boolean(ed.weather) && !(compactWidth() && showIssuesLink);
  const issuesLabel = issueCount > 1 ? `Issues (${issueCount})` : "Issues";
  const showBottomRow = Boolean(viewingArchive) || showFullIssue;

  return zk.ui.column(
    [
      zk.ui.row(
        [
          zk.ui.text(leftMeta, { font: "sans", size: "xsmall", tone: "secondary", caps: true, lines: 1 }),
          showWeather &&
            zk.ui.text(ed.weather!, {
              width: "auto",
              font: "sans",
              size: "xsmall",
              tone: "secondary",
              align: "end",
              lines: 1,
            }),
          showIssuesLink &&
            zk.ui.text(issuesLabel, {
              id: "open-issues",
              width: "auto",
              font: "sans",
              size: "xsmall",
              weight: "medium",
              lines: 1,
            }),
          zk.ui.text("Refresh", {
            id: "refresh-edition",
            width: "auto",
            font: "sans",
            size: "xsmall",
            weight: "medium",
            lines: 1,
          }),
          zk.ui.text("Settings ›", {
            id: "open-settings",
            width: "auto",
            font: "sans",
            size: "xsmall",
            weight: "medium",
            lines: 1,
          }),
        ],
        { align: "center", gap: compactWidth() ? "small" : "medium" },
      ),
      zk.ui.text(ed.title, { font: "serif", weight: "bold", size: "title", align: "center" }),
      zk.ui.text(subLine, { font: "serif", italic: true, size: "small", tone: "secondary", align: "center" }),
      showBottomRow &&
        zk.ui.row(
          [
            viewingArchive && pill("ARCHIVE", "auto", "light"),
            viewingArchive &&
              zk.ui.text("‹ Back to latest", {
                id: "back-to-latest",
                width: "auto",
                font: "sans",
                size: "small",
                weight: "medium",
                lines: 1,
              }),
            zk.ui.spacer(),
            showFullIssue &&
              zk.ui.box(
                zk.ui.text(compactWidth() ? "\u00A0Read Issue ›\u00A0" : "\u00A0Read Full Issue ›\u00A0", {
                  font: "sans",
                  size: "small",
                  weight: "bold",
                  align: "center",
                  lines: 1,
                }),
                {
                  id: "read-full-issue",
                  fill: "ink",
                  pad: "xsmall",
                  radius: "small",
                  width: "auto",
                },
              ),
          ],
          { align: "center", gap: "small" },
        ),
      zk.ui.divider(),
    ],
    { gap: "xsmall" },
  );
}

interface ArticleActionOpts {
  manualRead: boolean;
  showLike: boolean;
}

function articleActionRow(article: GazetteArticle, state: State, opts: ArticleActionOpts): Block {
  const isRead = state.readIds.includes(article.id);
  const isSaved = state.savedIds.includes(article.id);
  const isLiked = Boolean(state.likes[article.id]);
  const fmt = articleFormatBadge(article);
  const tight = compactWidth() || (wideLayout() && zk.display.width < 1500);
  const extraCount = (opts.manualRead ? 1 : 0) + (opts.showLike ? 1 : 0);
  const compactLabels = tight || extraCount >= 2;

  const openText = fmt
    ? opts.manualRead
      ? compactLabels
        ? `${fmt} ›`
        : `Open ${fmt} ›`
      : isRead
        ? compactLabels
          ? `✓ ${fmt} ›`
          : `✓ Read · Open ${fmt} ›`
        : compactLabels
          ? `${fmt} ›`
          : `Open ${fmt} ›`
    : opts.manualRead
      ? compactLabels
        ? "Open ›"
        : "Read ›"
      : isRead
        ? compactLabels
          ? "✓ Read ›"
          : "✓ Read · Open again ›"
        : compactLabels
          ? "Read ›"
          : "Read in Preview ›";

  return zk.ui.row(
    [
      zk.ui.text(openText, {
        id: `read-link:${article.id}`,
        font: "sans",
        size: "small",
        weight: "medium",
        tone: isRead ? "secondary" : "ink",
        lines: 1,
      }),
      opts.manualRead &&
        zk.ui.text(isRead ? "✓ Read" : compactLabels ? "○ Read" : "○ Mark read", {
          id: `toggle-read:${article.id}`,
          width: "auto",
          font: "sans",
          size: "small",
          weight: isRead ? "bold" : "regular",
          tone: isRead ? "ink" : "secondary",
          lines: 1,
        }),
      opts.showLike &&
        zk.ui.text(isLiked ? (compactLabels ? "♥" : "♥ Liked") : compactLabels ? "♡" : "♡ Like", {
          id: `like:${article.id}`,
          width: "auto",
          font: "sans",
          size: "small",
          weight: isLiked ? "bold" : "regular",
          tone: isLiked ? "ink" : "secondary",
          lines: 1,
        }),
      zk.ui.text(isSaved ? "★ Saved" : compactLabels ? "☆ Save" : "☆ Save to Zotero", {
        id: `save:${article.id}`,
        width: "auto",
        font: "sans",
        size: "small",
        weight: isSaved ? "bold" : "regular",
        tone: isSaved ? "ink" : "secondary",
        lines: 1,
      }),
    ],
    { align: "center", gap: compactLabels ? "small" : "medium" },
  );
}

function leadBlock(article: GazetteArticle, state: State, opts: ArticleActionOpts): Block {
  const byline = [article.source, article.author, article.readTime].filter(Boolean).join(" · ");
  const isRead = state.readIds.includes(article.id);
  const fmt = articleFormatBadge(article);
  return zk.ui.column(
    [
      zk.ui.box(
        zk.ui.column(
          [
            zk.ui.row(
              [
                zk.ui.text(article.kicker ?? article.source ?? "LEAD", { style: "label", caps: true }),
                fmt && pill(fmt, "auto", "light"),
                article.isNew && !isRead && pill("NEW"),
              ],
              { align: "center", gap: "small" },
            ),
            zk.ui.text(article.title, {
              font: "serif",
              weight: "bold",
              size: "large",
              tone: isRead ? "secondary" : "ink",
              lines: 3,
            }),
            byline && zk.ui.text(byline, { font: "sans", size: "small", tone: "secondary", lines: 1 }),
            article.summary && zk.ui.text(article.summary, { font: "serif", size: "body", lines: 4 }),
          ],
          { gap: "xsmall" },
        ),
        { id: `read:${article.id}`, pad: "none" },
      ),
      articleActionRow(article, state, opts),
    ],
    { gap: "small" },
  );
}

function dispatchBlock(article: GazetteArticle, state: State, opts: ArticleActionOpts): Block {
  const isRead = state.readIds.includes(article.id);
  const fmt = articleFormatBadge(article);
  return zk.ui.column(
    [
      zk.ui.box(
        zk.ui.column(
          [
            zk.ui.row(
              [
                zk.ui.text(article.kicker ?? article.source ?? "DISPATCH", { style: "label", caps: true }),
                fmt && pill(fmt, "auto", "light"),
                article.isNew && !isRead && pill("NEW"),
                article.readTime &&
                  zk.ui.text(article.readTime, {
                    width: "auto",
                    font: "sans",
                    size: "xsmall",
                    tone: "secondary",
                  }),
              ],
              { align: "center", gap: "small" },
            ),
            zk.ui.text(article.title, {
              font: "serif",
              weight: "bold",
              size: "body",
              tone: isRead ? "secondary" : "ink",
              lines: 2,
            }),
            article.summary &&
              zk.ui.text(article.summary, { font: "serif", size: "small", tone: "secondary", lines: 2 }),
          ],
          { gap: "xsmall" },
        ),
        { id: `read:${article.id}`, pad: "none" },
      ),
      articleActionRow(article, state, opts),
    ],
    { gap: "xsmall" },
  );
}

// ───────────────────────────── Modular Front Page Widgets ─────────────────────────────

function renderWidget(
  w: GazetteWidget,
  compact: boolean,
  ed: GazetteEdition,
  state: State,
  prefs: Prefs,
  widgetsById: Map<string, GazetteWidget>,
  seq: { n: number },
  depth = 0,
): Child {
  if (depth > 12) return null;
  switch (w.kind) {
    case "agenda": {
      const maxToday = compact ? Math.min(w.maxToday ?? 4, 4) : (w.maxToday ?? 4);
      const maxUp = compact ? 0 : (w.maxUpcoming ?? 3);
      const upcoming = (w.upcoming ?? []).slice(0, maxUp);
      return zk.ui.box(
        zk.ui.column(
          [
            zk.ui.row(
              [
                label(w.title ?? "Today"),
                w.tabId &&
                  zk.ui.text("Full ›", {
                    id: `wjump:${w.id}:${w.tabId}`,
                    width: "auto",
                    font: "sans",
                    size: "small",
                    weight: "medium",
                  }),
              ],
              { align: "center" },
            ),
            ...(w.today.length === 0
              ? [zk.ui.text("Clear schedule today.", { font: "serif", italic: true, size: "small", tone: "secondary" })]
              : w.today.slice(0, maxToday).map((ev) =>
                  zk.ui.row(
                    [
                      zk.ui.text(ev.time, { width: "24%", font: "sans", size: "small", weight: "bold" }),
                      zk.ui.column(
                        [
                          zk.ui.text(ev.title, { font: "sans", size: "small", weight: "medium", lines: 1 }),
                          ev.place &&
                            zk.ui.text(ev.place, { font: "sans", size: "xsmall", tone: "secondary", lines: 1 }),
                        ],
                        { gap: "none" },
                      ),
                    ],
                    { align: "top", gap: "small" },
                  ),
                )),
            upcoming.length > 0 && zk.ui.divider(),
            upcoming.length > 0 && label("Next Up"),
            ...upcoming.map((ev) =>
              zk.ui.row(
                [
                  zk.ui.text((ev.day ?? "").slice(0, 6), {
                    width: "26%",
                    font: "sans",
                    size: "xsmall",
                    tone: "secondary",
                  }),
                  zk.ui.text(`${ev.time} ${ev.title}`, { font: "sans", size: "xsmall", lines: 1 }),
                ],
                { align: "top", gap: "xsmall" },
              ),
            ),
          ],
          { gap: "small" },
        ),
        { border: "thin", pad: widgetPad(), radius: "small" },
      );
    }

    case "listings": {
      const newCount = w.items.filter((c) => c.isNew).length;
      const limit = compact ? Math.min(w.maxItems ?? 2, 2) : (w.maxItems ?? 3);
      const shown = w.items.slice(0, limit);
      return zk.ui.box(
        zk.ui.column(
          [
            zk.ui.row(
              [label(w.title ?? "Watch"), newCount > 0 && pill(`${newCount} NEW`)],
              { align: "center", gap: "small" },
            ),
            ...(shown.length === 0
              ? [zk.ui.text("No upcoming items.", { font: "serif", italic: true, size: "small", tone: "secondary" })]
              : shown.flatMap((c, idx): Child[] => [
                  zk.ui.box(
                    zk.ui.column(
                      [
                        zk.ui.row(
                          [
                            zk.ui.text(c.when, { font: "sans", size: "xsmall", weight: "bold", tone: "secondary" }),
                            c.isNew &&
                              zk.ui.text("● NEW", { width: "auto", font: "sans", size: "xsmall", weight: "bold" }),
                          ],
                          { align: "center", gap: "small" },
                        ),
                        zk.ui.text(`${c.venue} — ${c.title}`, { font: "serif", weight: "bold", size: "small", lines: 2 }),
                        (c.subtitle || c.meta) &&
                          zk.ui.text([c.subtitle, c.meta].filter(Boolean).join(" · "), {
                            font: "sans",
                            size: "xsmall",
                            tone: "secondary",
                            lines: 1,
                          }),
                      ],
                      { gap: "none" },
                    ),
                    { id: `wlisting:${w.id}:${w.tabId ?? ""}:${c.id}`, pad: "none" },
                  ),
                  idx < shown.length - 1 && zk.ui.divider(),
                ])),
            w.tabId &&
              zk.ui.text(`All ${w.items.length} ›`, {
                id: `wjump:${w.id}:${w.tabId}`,
                align: "end",
                font: "sans",
                size: "small",
                weight: "medium",
              }),
          ],
          { gap: "small" },
        ),
        { fill: "light", border: "thin", pad: widgetPad(), radius: "small" },
      );
    }

    case "weather": {
      const days = (w.days ?? []).slice(0, compact ? 3 : 4);
      return zk.ui.box(
        zk.ui.column(
          [
            label(w.title ?? (w.location ? `Weather · ${w.location}` : "Weather")),
            w.current && zk.ui.text(w.current, { font: "serif", weight: "bold", size: "body", lines: 2 }),
            w.summary && zk.ui.text(w.summary, { font: "sans", size: "xsmall", tone: "secondary", lines: 2 }),
            days.length > 0 && zk.ui.divider(),
            ...days.map((d) =>
              zk.ui.row(
                [
                  zk.ui.text(d.day, { width: "16%", font: "sans", size: "xsmall", weight: "bold", lines: 1 }),
                  zk.ui.text(d.temp, { width: "28%", font: "sans", size: "xsmall", lines: 1 }),
                  zk.ui.text(d.desc, { font: "sans", size: "xsmall", tone: "secondary", lines: 1 }),
                ],
                { align: "center", gap: "xsmall" },
              ),
            ),
          ],
          { gap: "xsmall" },
        ),
        { fill: "light", border: "thin", pad: widgetPad(), radius: "small" },
      );
    }

    case "facts":
      return zk.ui.box(
        zk.ui.column(
          [
            label(w.title ?? "At a Glance"),
            ...w.items.slice(0, compact ? 4 : 6).map((item) =>
              zk.ui.row(
                [
                  zk.ui.column(
                    [
                      zk.ui.text(item.label, { font: "sans", size: "small", weight: "medium", lines: 1 }),
                      item.note &&
                        zk.ui.text(item.note, { font: "sans", size: "xsmall", tone: "secondary", lines: 1 }),
                    ],
                    { gap: "none" },
                  ),
                  zk.ui.text(item.value, { width: "auto", font: "serif", weight: "bold", size: "body" }),
                ],
                { align: "center", gap: "small" },
              ),
            ),
          ],
          { gap: "small" },
        ),
        { fill: w.tone === "light" ? "light" : "none", border: "thin", pad: widgetPad(), radius: "small" },
      );

    case "note":
      return zk.ui.box(
        zk.ui.column(
          [
            w.title && label(w.title),
            zk.ui.text(w.body, { font: "serif", size: "small", lines: compact ? 5 : 8 }),
            w.footer && zk.ui.text(w.footer, { font: "sans", size: "xsmall", tone: "secondary", lines: 1 }),
          ],
          { gap: "xsmall" },
        ),
        { fill: w.tone === "light" ? "light" : "none", border: "thin", pad: widgetPad(), radius: "small" },
      );

    case "quote":
      return zk.ui.quote({ text: w.text, source: w.source });

    case "custom":
      return renderCustomNode(w.node, ed, state, prefs, widgetsById, seq, compact, depth + 1);
  }
}

// ───────────────────────────── Server-Side Custom Layout Renderer ─────────────────────────────

function renderCustomNode(
  node: GazetteNode,
  ed: GazetteEdition,
  state: State,
  prefs: Prefs,
  widgetsById: Map<string, GazetteWidget>,
  seq: { n: number },
  compact: boolean,
  depth = 0,
): Child {
  if (!node || typeof node !== "object" || depth > 12) return null;
  const tapId = (o: { openArticle?: string; openListing?: string; openTab?: string; saveArticle?: string }): string | undefined => {
    const tag = `n${++seq.n}`;
    if (o.openArticle) return `nread:${tag}:${o.openArticle}`;
    if (o.openListing) return `nlist:${tag}:${o.openListing}`;
    if (o.openTab) return `njump:${tag}:${o.openTab}`;
    if (o.saveArticle) return `nsave:${tag}:${o.saveArticle}`;
    return undefined;
  };
  switch (node.kind) {
    case "column":
      return zk.ui.column(
        (node.children ?? []).map((c) => renderCustomNode(c, ed, state, prefs, widgetsById, seq, compact, depth + 1)),
        { gap: node.gap, width: node.width },
      );
    case "row":
      return zk.ui.row(
        (node.children ?? []).slice(0, 12).map((c) => renderCustomNode(c, ed, state, prefs, widgetsById, seq, compact, depth + 1)),
        { gap: node.gap, align: node.align, width: node.width },
      );
    case "box": {
      const inner = renderCustomNode(node.child, ed, state, prefs, widgetsById, seq, compact, depth + 1);
      if (!inner) return null;
      return zk.ui.box(inner, {
        border: node.border,
        fill: node.fill,
        pad: node.pad,
        radius: node.radius,
        width: node.width,
        id: tapId(node),
      });
    }
    case "text":
      return zk.ui.text(String(node.text ?? ""), {
        style: node.style,
        font: node.font,
        weight: node.weight,
        size: node.size,
        tone: node.tone,
        align: node.align,
        caps: node.caps,
        italic: node.italic,
        lines: node.lines,
        width: node.width,
        id: tapId(node),
      });
    case "pill":
      return pill(node.text, node.width ?? "auto", node.tone ?? "ink");
    case "divider":
      return zk.ui.divider();
    case "space":
      return zk.ui.space();
    case "spacer":
      return zk.ui.spacer();
    case "notice":
      return zk.ui.notice(node.text);
    case "quote":
      return zk.ui.quote({ text: node.text, source: node.source });
    case "widget": {
      const w = widgetsById.get(node.widgetId);
      if (!w || prefs.hiddenWidgets.includes(w.id)) return null;
      return renderWidget(w, compact, ed, state, prefs, widgetsById, seq, depth + 1);
    }
    case "article": {
      const a = findArticle(ed, node.articleId);
      if (!a) return null;
      const opts: ArticleActionOpts = {
        manualRead: !prefs.autoMarkRead,
        showLike: showLikesFor(prefs, activeGazetteOf(prefs), ed),
      };
      return node.variant === "lead" ? leadBlock(a, state, opts) : dispatchBlock(a, state, opts);
    }
    default:
      return null;
  }
}

// ───────────────────────────── Section Renderers ─────────────────────────────

function renderFrontPage(ed: GazetteEdition, state: State, prefs: Prefs): Child[] {
  if (ed.layout) {
    const picked = landscapeBroadsheet()
      ? (ed.layout.landscape ?? ed.layout.portrait)
      : wideLayout()
        ? (ed.layout.portrait ?? ed.layout.compact)
        : (ed.layout.compact ?? ed.layout.portrait);
    if (picked) {
      const widgetsById = new Map(resolveWidgets(ed).map((w) => [w.id, w]));
      const rendered = renderCustomNode(picked, ed, state, prefs, widgetsById, { n: 0 }, landscapeBroadsheet());
      if (rendered) return [rendered];
    }
  }
  const articlesTab = ed.tabs.find((t): t is Extract<GazetteTab, { kind: "articles" }> => t.kind === "articles");
  const articles = articlesTab?.items ?? [];
  const lead = articles.find((a) => a.lead) ?? articles[0];
  const dispatches = articles.filter((a) => a !== lead).slice(0, 3);

  const allWidgets = resolveWidgets(ed);
  const widgetsById = new Map(allWidgets.map((w) => [w.id, w]));
  const seq = { n: 0 };
  const visibleWidgets = allWidgets.filter((w) => !prefs.hiddenWidgets.includes(w.id));
  const quoteWidget = visibleWidgets.find((w) => w.kind === "quote");
  const railWidgets = visibleWidgets.filter((w) => !landscapeBroadsheet() || w !== quoteWidget);

  const opts: ArticleActionOpts = {
    manualRead: !prefs.autoMarkRead,
    showLike: showLikesFor(prefs, activeGazetteOf(prefs), ed),
  };

  if (visibleWidgets.length === 0) {
    if (wideLayout() && lead && dispatches.length > 0) {
      const col1 = zk.ui.column([leadBlock(lead, state, opts)], { gap: "small", width: "52%" });
      const col2 = zk.ui.column(
        [
          label("Dispatches & Curated Reads"),
          ...dispatches.flatMap((a, idx): Child[] => [
            dispatchBlock(a, state, opts),
            idx < dispatches.length - 1 && zk.ui.divider(),
          ]),
        ],
        { gap: "small", width: "48%" },
      );
      return [zk.ui.row([col1, col2], { align: "top", gap: "large" })];
    }
    return [
      lead && leadBlock(lead, state, opts),
      lead && dispatches.length > 0 && zk.ui.divider(),
      ...dispatches.flatMap((a, idx): Child[] => [
        dispatchBlock(a, state, opts),
        idx < dispatches.length - 1 && zk.ui.divider(),
      ]),
    ];
  }

  if (landscapeBroadsheet() && lead) {
    const tightLand = zk.display.height < 1500;
    const landDispatches = tightLand ? dispatches.slice(0, 2) : dispatches;
    const extraLandDispatches = tightLand ? dispatches.slice(2) : [];
    const col1 = zk.ui.column(
      [
        leadBlock(lead, state, opts),
        quoteWidget && zk.ui.divider(),
        quoteWidget && renderWidget(quoteWidget, true, ed, state, prefs, widgetsById, seq),
      ],
      { gap: "small", width: "36%" },
    );
    const col2 = zk.ui.column(
      [
        label("Dispatches & Curated Reads"),
        ...landDispatches.flatMap((a, idx): Child[] => [
          dispatchBlock(a, state, opts),
          idx < landDispatches.length - 1 && zk.ui.divider(),
        ]),
      ],
      { gap: "small", width: "35%" },
    );
    const col3 = zk.ui.column(
      railWidgets.slice(0, 2).map((w) => renderWidget(w, true, ed, state, prefs, widgetsById, seq)),
      { gap: "small", width: "29%" },
    );
    return [
      zk.ui.row([col1, col2, col3], { align: "top", gap: "medium" }),
      ...extraLandDispatches.flatMap((a): Child[] => [zk.ui.divider(), dispatchBlock(a, state, opts)]),
      ...railWidgets.slice(2).map((w) => renderWidget(w, true, ed, state, prefs, widgetsById, seq)),
    ];
  }

  const tightHeight = zk.display.height < 2000;
  const veryTightHeight = zk.display.height < 1850;
  const maxFrontDispatches = wideLayout() && veryTightHeight ? 1 : wideLayout() && tightHeight ? 2 : dispatches.length;
  const frontDispatches = dispatches.slice(0, maxFrontDispatches);
  const extraDispatches = dispatches.slice(maxFrontDispatches);

  const mainColChildren: Child[] = [];
  if (lead) {
    mainColChildren.push(leadBlock(lead, state, opts));
    if (frontDispatches.length > 0) mainColChildren.push(zk.ui.divider(), label("Dispatches & Curated Reads"));
  }
  for (let i = 0; i < frontDispatches.length; i++) {
    mainColChildren.push(dispatchBlock(frontDispatches[i]!, state, opts));
    if (i < frontDispatches.length - 1) mainColChildren.push(zk.ui.divider());
  }

  if (wideLayout()) {
    const maxFrontWidgets = veryTightHeight ? 2 : tightHeight ? 3 : visibleWidgets.length;
    const frontWidgets = visibleWidgets.slice(0, maxFrontWidgets);
    const extraWidgets = visibleWidgets.slice(maxFrontWidgets);
    const mainCol = zk.ui.column(mainColChildren, { gap: "small", width: "60%" });
    const rail = zk.ui.column(
      frontWidgets.map((w) => renderWidget(w, tightHeight, ed, state, prefs, widgetsById, seq)),
      { gap: tightHeight ? "small" : "medium", width: "40%" },
    );
    return [
      zk.ui.row([mainCol, rail], { align: "top", gap: tightHeight ? "medium" : "large" }),
      ...extraDispatches.flatMap((a): Child[] => [zk.ui.divider(), dispatchBlock(a, state, opts)]),
      ...extraWidgets.map((w) => renderWidget(w, tightHeight, ed, state, prefs, widgetsById, seq)),
    ];
  }

  return [
    lead && leadBlock(lead, state, opts),
    lead && zk.ui.divider(),
    ...visibleWidgets.map((w) => renderWidget(w, false, ed, state, prefs, widgetsById, seq)),
    dispatches.length > 0 && zk.ui.divider(),
    ...dispatches.flatMap((a, idx): Child[] => [
      dispatchBlock(a, state, opts),
      idx < dispatches.length - 1 && zk.ui.divider(),
    ]),
  ];
}

function renderListingsTab(tab: Extract<GazetteTab, { kind: "listings" }>, state: State): Child[] {
  const categories = [...new Set(tab.items.map((i) => i.category).filter((c): c is string => Boolean(c)))];
  const newCount = tab.items.filter((c) => c.isNew).length;
  const active = state.filters[tab.id] ?? "all";
  const chips: { id: string; title: string }[] = [
    { id: "all", title: `All (${tab.items.length})` },
    ...(newCount > 0 ? [{ id: "new", title: `New (${newCount})` }] : []),
    ...categories.slice(0, 5).map((c) => ({ id: c, title: c })),
  ];
  const filtered = tab.items.filter((c) => {
    if (active === "all") return true;
    if (active === "new") return Boolean(c.isNew);
    return c.category === active;
  });

  return [
    zk.ui.row(
      [
        label(tab.heading ?? tab.title),
        zk.ui.text("Tap any item to preview details", {
          width: "auto",
          font: "sans",
          size: "xsmall",
          tone: "secondary",
        }),
      ],
      { align: "center" },
    ),
    chips.length > 1 &&
      zk.ui.chips({
        id: `filter:${tab.id}`,
        select: "one",
        chips,
        selected: [active],
      }),
    ...filtered.map((c) =>
      zk.ui.box(
        zk.ui.column(
          [
            zk.ui.row(
              [
                zk.ui.text(`${c.when}  ·  ${c.venue}`, { font: "sans", size: "small", weight: "bold" }),
                c.isNew && pill("NEW"),
                c.meta &&
                  zk.ui.text(c.meta, { width: "auto", font: "sans", size: "small", tone: "secondary" }),
              ],
              { align: "center", gap: "small" },
            ),
            zk.ui.text(c.title, { font: "serif", weight: "bold", size: "large", lines: 2 }),
            c.subtitle && zk.ui.text(c.subtitle, { font: "sans", size: "small", tone: "secondary" }),
            c.summary && zk.ui.text(c.summary, { font: "serif", size: "body", lines: 2 }),
            c.note &&
              zk.ui.text(c.note, { font: "serif", italic: true, size: "small", tone: "secondary", lines: 2 }),
          ],
          { gap: "xsmall" },
        ),
        {
          id: `listing:${tab.id}:${c.id}`,
          border: "thin",
          fill: c.isNew ? "light" : "none",
          pad: "medium",
          radius: "small",
        },
      ),
    ),
  ];
}

function renderAgendaTab(tab: Extract<GazetteTab, { kind: "agenda" }>): Child[] {
  const wide = wideLayout();
  const tightWide = wide && zk.display.height < 2000;
  const pad = tightWide ? widgetPad() : "medium";
  const timeW: zk.ui.Percent = wide && zk.display.width < 1500 ? "22%" : "18%";

  const todayCard = (ev: (typeof tab.today)[number]) =>
    zk.ui.box(
      zk.ui.row(
        [
          zk.ui.text(ev.time, { width: timeW, font: "sans", size: "body", weight: "bold", lines: 1 }),
          zk.ui.column(
            [
              zk.ui.text(ev.title, { font: "serif", weight: "bold", size: "body" }),
              ev.place && zk.ui.text(ev.place, { font: "sans", size: "small", tone: "secondary" }),
              ev.note && zk.ui.text(ev.note, { font: "serif", italic: true, size: "small", tone: "secondary" }),
            ],
            { gap: "xsmall" },
          ),
        ],
        { align: "top", gap: tightWide ? "small" : "medium" },
      ),
      { border: "thin", pad, radius: "small" },
    );

  const veryTightWide = wide && zk.display.height < 1850;
  const frontToday = veryTightWide ? tab.today.slice(0, 3) : tightWide ? tab.today.slice(0, 4) : tab.today;
  const extraToday = veryTightWide ? tab.today.slice(3) : tightWide ? tab.today.slice(4) : [];
  const allUpcoming = tab.upcoming ?? [];
  const frontUpcoming = veryTightWide ? allUpcoming.slice(0, 3) : tightWide ? allUpcoming.slice(0, 4) : allUpcoming;
  const extraUpcoming = veryTightWide ? allUpcoming.slice(3) : tightWide ? allUpcoming.slice(4) : [];
  const allForecast = tab.forecast ?? [];
  const frontForecast = tightWide ? allForecast.slice(0, 3) : allForecast;
  const extraForecast = tightWide ? allForecast.slice(3) : [];

  const todayCol = zk.ui.column(
    [
      label(tab.todayTitle ?? "Today"),
      ...(frontToday.length === 0 ? [zk.ui.notice("Nothing scheduled today.")] : frontToday.map(todayCard)),
    ],
    { gap: "small", width: wide ? "56%" : "fill" },
  );

  const upcomingRow = (ev: (typeof allUpcoming)[number]) =>
    zk.ui.column(
      [
        zk.ui.text([ev.day, ev.time].filter(Boolean).join(" · "), {
          font: "sans",
          size: "small",
          weight: "bold",
          lines: 1,
        }),
        zk.ui.text(ev.title, { font: "serif", size: "body", lines: 1 }),
        ev.place && zk.ui.text(ev.place, { font: "sans", size: "xsmall", tone: "secondary", lines: 1 }),
      ],
      { gap: "none" },
    );

  const forecastRow = (f: (typeof allForecast)[number]) =>
    zk.ui.row(
      [
        zk.ui.text(f.day, { width: "18%", font: "sans", size: "small", weight: "bold", lines: 1 }),
        zk.ui.text(f.temp, { width: "28%", font: "sans", size: "small", lines: 1 }),
        zk.ui.text(f.desc, { font: "sans", size: "small", tone: "secondary", lines: 1 }),
      ],
      { align: "center", gap: "small" },
    );

  const sideCol = zk.ui.column(
    [
      frontUpcoming.length > 0 &&
        zk.ui.box(
          zk.ui.column([label(tab.upcomingTitle ?? "Coming Up"), ...frontUpcoming.map(upcomingRow)], { gap: "small" }),
          { border: "thin", pad, radius: "small" },
        ),
      frontForecast.length > 0 &&
        zk.ui.box(
          zk.ui.column([label(tab.forecastTitle ?? "Weather"), ...frontForecast.map(forecastRow)], { gap: "small" }),
          { fill: "light", border: "thin", pad, radius: "small" },
        ),
    ],
    { gap: tightWide ? "small" : "medium", width: wide ? "44%" : "fill" },
  );

  return [
    tab.sourceNote && zk.ui.text(tab.sourceNote, { font: "sans", size: "small", tone: "secondary" }),
    ...(wide ? [zk.ui.row([todayCol, sideCol], { align: "top", gap: tightWide ? "medium" : "large" })] : [todayCol, sideCol]),
    ...extraToday.map(todayCard),
    extraUpcoming.length > 0 &&
      zk.ui.box(
        zk.ui.column([label(`${tab.upcomingTitle ?? "Coming Up"} (More)`), ...extraUpcoming.map(upcomingRow)], { gap: "small" }),
        { border: "thin", pad, radius: "small" },
      ),
    extraForecast.length > 0 &&
      zk.ui.box(
        zk.ui.column([label(`${tab.forecastTitle ?? "Weather"} (Extended)`), ...extraForecast.map(forecastRow)], { gap: "small" }),
        { fill: "light", border: "thin", pad, radius: "small" },
      ),
  ];
}

function renderArticlesTab(tab: Extract<GazetteTab, { kind: "articles" }>, state: State, opts: ArticleActionOpts): Child[] {
  const active = state.filters[tab.id] ?? "all";
  const unread = tab.items.filter((a) => !state.readIds.includes(a.id)).length;
  const liked = tab.items.filter((a) => Boolean(state.likes[a.id])).length;
  const saved = tab.items.filter((a) => state.savedIds.includes(a.id)).length;
  const showLikedChip = opts.showLike || liked > 0;
  const filtered = tab.items.filter((a) => {
    if (active === "unread") return !state.readIds.includes(a.id);
    if (active === "liked") return Boolean(state.likes[a.id]);
    if (active === "saved") return state.savedIds.includes(a.id);
    return true;
  });

  return [
    label(tab.heading ?? `${tab.title} · Opens in Preview`),
    zk.ui.chips({
      id: `filter:${tab.id}`,
      select: "one",
      chips: [
        { id: "all", title: `All (${tab.items.length})` },
        { id: "unread", title: `Unread (${unread})` },
        ...(showLikedChip ? [{ id: "liked", title: `Liked (${liked})` }] : []),
        { id: "saved", title: `Saved (${saved})` },
      ],
      selected: [active],
    }),
    filtered.length === 0 &&
      zk.ui.notice(
        active === "saved"
          ? "Nothing saved to Zotero from this edition yet. Highlight in Preview or tap ☆ Save to Zotero."
          : active === "liked"
            ? "No liked articles in this section yet. Tap ♡ Like on pieces you want more of."
            : "You have read every piece in this section.",
      ),
    ...filtered.map((a) => {
      const isRead = state.readIds.includes(a.id);
      const fmt = articleFormatBadge(a);
      return zk.ui.box(
        zk.ui.column(
          [
            zk.ui.box(
              zk.ui.column(
                [
                  zk.ui.row(
                    [
                      zk.ui.text(a.kicker ?? a.source ?? "ARTICLE", { style: "label", caps: true }),
                      fmt && pill(fmt, "auto", "light"),
                      a.isNew && !isRead && pill("NEW"),
                      zk.ui.text([a.source, a.readTime].filter(Boolean).join(" · "), {
                        width: "auto",
                        font: "sans",
                        size: "xsmall",
                        tone: "secondary",
                      }),
                    ],
                    { align: "center", gap: "small" },
                  ),
                  zk.ui.text(a.title, {
                    font: "serif",
                    weight: "bold",
                    size: "large",
                    tone: isRead ? "secondary" : "ink",
                    lines: 2,
                  }),
                  a.summary && zk.ui.text(a.summary, { font: "serif", size: "body", lines: 3 }),
                  a.whyNote &&
                    zk.ui.text(`Why today: ${a.whyNote}`, {
                      font: "serif",
                      italic: true,
                      size: "small",
                      tone: "secondary",
                      lines: 2,
                    }),
                ],
                { gap: "xsmall" },
              ),
              { id: `read:${a.id}`, pad: "none" },
            ),
            zk.ui.divider(),
            articleActionRow(a, state, opts),
          ],
          { gap: "small" },
        ),
        { border: "thin", pad: "medium", radius: "small" },
      );
    }),
  ];
}

function renderBriefsTab(tab: Extract<GazetteTab, { kind: "briefs" }>): Child[] {
  return [
    label(tab.heading ?? tab.title),
    ...tab.items.map((b) =>
      zk.ui.box(
        zk.ui.column(
          [
            b.kicker && label(b.kicker),
            zk.ui.text(b.title, { font: "serif", weight: "bold", size: "large" }),
            ...b.bullets.map((line) => zk.ui.text(`•  ${line}`, { font: "serif", size: "body" })),
            b.note && zk.ui.text(b.note, { font: "serif", italic: true, size: "small", tone: "secondary" }),
          ],
          { gap: "xsmall" },
        ),
        { border: "thin", pad: "medium", radius: "small" },
      ),
    ),
  ];
}

// ───────────────────────────── Active Preview Tracking ─────────────────────────────

type PreviewTarget =
  | { kind: "article"; article: GazetteArticle }
  | { kind: "listing"; listing: GazetteListing }
  | { kind: "issue"; edition: GazetteEdition };

let activePreview: PreviewTarget | null = null;
let noticeText: string | null = null;

type PreviewDocInput =
  | { html: string; title: string; baseUrl?: string }
  | { url: string; title?: string }
  | { file: string; title?: string };

/** Opens Preview with Save/highlights when supported (app 0.15.4+), falling back gracefully on 0.12–0.15.3. */
async function openPreview(doc: PreviewDocInput, save: boolean | "prompt"): Promise<void> {
  try {
    await zk.reader.open({ ...doc, save });
  } catch (err) {
    if (String(err).includes('unknown field "save"')) {
      await zk.reader.open(doc);
    } else {
      throw err;
    }
  }
}

async function openArticlePreview(article: GazetteArticle, prefs: Prefs): Promise<boolean> {
  const saveMode: boolean | "prompt" = prefs.savePrompt === "always" ? "prompt" : true;
  const target = articleDocTarget(article);
  activePreview = { kind: "article", article };
  try {
    if (target?.kind === "file") {
      try {
        await openPreview({ file: target.file, title: article.title }, saveMode);
      } catch (err) {
        // Running on an older app without local `file` preview support: fall back to pdfUrl or summary HTML.
        if (String(err).includes('unknown field "file"')) {
          if (article.pdfUrl?.trim()) {
            await openPreview({ url: article.pdfUrl.trim(), title: article.title }, saveMode);
          } else {
            noticeText = "Update Zotero for Kindle to open local PDF files directly (showing summary).";
            await openPreview({ html: articleToHtml(article), title: article.title, baseUrl: article.url }, saveMode);
          }
        } else {
          throw err;
        }
      }
    } else if (target?.kind === "url") {
      await openPreview({ url: target.url, title: article.title }, saveMode);
    } else {
      await openPreview({ html: articleToHtml(article), title: article.title, baseUrl: article.url }, saveMode);
    }
    return true;
  } catch (err) {
    activePreview = null;
    const msg = String(err).replace(/^Error:\s*/, "");
    noticeText = msg === "Cancelled" ? "Download cancelled." : `Couldn't open ${target ? target.format.toUpperCase() : "article"}: ${msg}`;
    return false;
  }
}

async function openListingPreview(item: GazetteListing, sectionTitle: string, prefs: Prefs): Promise<boolean> {
  const saveMode: boolean | "prompt" = prefs.savePrompt === "always" ? "prompt" : true;
  const title = `${item.venue} — ${item.title}`;
  const target = listingDocTarget(item);
  activePreview = { kind: "listing", listing: item };
  try {
    if (target?.kind === "file") {
      try {
        await openPreview({ file: target.file, title }, saveMode);
      } catch (err) {
        if (String(err).includes('unknown field "file"')) {
          if (item.pdfUrl?.trim()) {
            await openPreview({ url: item.pdfUrl.trim(), title }, saveMode);
          } else {
            await openPreview({ html: listingToHtml(item, sectionTitle), title, baseUrl: item.url }, saveMode);
          }
        } else {
          throw err;
        }
      }
    } else if (target?.kind === "url") {
      await openPreview({ url: target.url, title }, saveMode);
    } else {
      await openPreview({ html: listingToHtml(item, sectionTitle), title, baseUrl: item.url }, saveMode);
    }
    return true;
  } catch (err) {
    activePreview = null;
    const msg = String(err).replace(/^Error:\s*/, "");
    noticeText = msg === "Cancelled" ? "Download cancelled." : `Couldn't open listing: ${msg}`;
    return false;
  }
}

async function openFullIssue(ed: GazetteEdition, gaz: GazetteSubscription, prefs: Prefs): Promise<void> {
  activePreview = { kind: "issue", edition: ed };
  await openPreview(
    {
      html: editionToHtml(ed),
      title: `${ed.title} — ${ed.dateLine}`,
      baseUrl: gaz.url || undefined,
    },
    prefs.savePrompt === "always" ? "prompt" : true,
  );
}

function findArticle(ed: GazetteEdition, id: string): GazetteArticle | undefined {
  for (const t of ed.tabs) {
    if (t.kind === "articles") {
      const hit = t.items.find((a) => a.id === id);
      if (hit) return hit;
    }
  }
  return undefined;
}

function findListing(ed: GazetteEdition, tabId: string, id: string): { sectionTitle: string; item: GazetteListing } | undefined {
  if (tabId) {
    const tab = ed.tabs.find((t): t is Extract<GazetteTab, { kind: "listings" }> => t.kind === "listings" && t.id === tabId);
    const hit = tab?.items.find((x) => x.id === id);
    if (tab && hit) return { sectionTitle: tab.title, item: hit };
  }
  for (const w of resolveWidgets(ed)) {
    if (w.kind === "listings") {
      const hit = w.items.find((x) => x.id === id);
      if (hit) return { sectionTitle: w.title ?? "Listing", item: hit };
    }
  }
  for (const t of ed.tabs) {
    if (t.kind === "listings") {
      const hit = t.items.find((x) => x.id === id);
      if (hit) return { sectionTitle: t.title, item: hit };
    }
  }
  return undefined;
}

// ───────────────────────────── Main Gazette Screen ─────────────────────────────

zk.screen("front", {
  title: "Today's Edition",
  main: true,
  render: async () => {
    const [state, prefs] = await Promise.all([loadState(), loadPrefs()]);
    const gaz = activeGazetteOf(prefs);
    const { edition: ed, latestEdition, viewingArchive } = await resolveEdition(state, prefs, gaz);
    const rt = runtimeOf(state, gaz.id);

    // Total issue count for the masthead Issues link (archived + distinct remote back-issues).
    const archivedIds = new Set(rt.archive.map((a) => a.id));
    const remoteExtra = (latestEdition.archive ?? []).filter((a) => !archivedIds.has(a.id)).length;
    const issueCount = Math.max(rt.archive.length + remoteExtra, 1);

    const narrowTabs = compactWidth();
    const segments = [
      { id: "front", text: narrowTabs ? "Front" : "Front Page" },
      ...ed.tabs.slice(0, 4).map((t) => {
        if (t.kind === "listings") {
          const n = t.items.filter((x) => x.isNew).length;
          return { id: t.id, text: n > 0 ? (narrowTabs ? `${t.title} (${n})` : `${t.title} (${n} new)`) : t.title };
        }
        if (t.kind === "articles") return { id: t.id, text: `${t.title} (${t.items.length})` };
        return { id: t.id, text: t.title };
      }),
    ];

    const activeTab = ed.tabs.find((t) => t.id === rt.tab);
    let body: Child[];
    if (!activeTab) body = renderFrontPage(ed, state, prefs);
    else if (activeTab.kind === "listings") body = renderListingsTab(activeTab, state);
    else if (activeTab.kind === "agenda") body = renderAgendaTab(activeTab);
    else if (activeTab.kind === "briefs") body = renderBriefsTab(activeTab);
    else if (activeTab.kind === "custom") {
      const widgetsById = new Map(resolveWidgets(ed).map((w) => [w.id, w]));
      const seq = { n: 0 };
      const compactCustom = landscapeBroadsheet() || zk.display.height < 2000;
      body = activeTab.blocks.map((node) => renderCustomNode(node, ed, state, prefs, widgetsById, seq, compactCustom));
    } else {
      body = renderArticlesTab(activeTab, state, {
        manualRead: !prefs.autoMarkRead,
        showLike: showLikesFor(prefs, gaz, ed),
      });
    }

    return zk.ui.column(
      [
        gazetteSwitcher(prefs),
        masthead(ed, viewingArchive, issueCount, showFullIssueFor(prefs, ed)),
        segmented(segments, activeTab ? activeTab.id : "front"),
        ...body,
        noticeText && zk.ui.notice(noticeText),
      ],
      { gap: compactWidth() || zk.display.height < 2000 ? "small" : "medium" },
    );
  },
  onEvent: async (e) => {
    const [state, prefs] = await Promise.all([loadState(), loadPrefs()]);
    const gaz = activeGazetteOf(prefs);
    const { edition: ed } = await resolveEdition(state, prefs, gaz);
    const rt = runtimeOf(state, gaz.id);

    if (e.kind === "open") {
      noticeText = null;
      zk.setBadge(null);
      let seenId = ed.id;
      if (gaz.url.trim() && !rt.viewingArchiveId) {
        const lastMs = rt.fetchedAt ? Date.parse(rt.fetchedAt) : 0;
        const isStale = !lastMs || Date.now() - lastMs >= OPEN_REFRESH_MIN_AGE_MS;
        if (isStale) {
          try {
            const { edition, isNew } = await fetchEdition(gaz, 8000);
            seenId = edition.id;
            if (isNew) noticeText = `Updated to “${edition.title}” (${edition.dateLine}).`;
          } catch (err) {
            console.warn("gazette refresh on open failed:", String(err));
          }
        }
      } else if (!gaz.url.trim()) {
        const local = await readLocalEdition(gaz);
        if (local) {
          await archiveEdition(gaz.id, local);
          seenId = local.id;
        }
      }
      await patchState((s) => {
        patchGazetteRuntime(s, gaz.id, (r) => {
          r.lastSeenEditionId = seenId;
        });
      });
      if (effectiveFeedbackUrl(gaz, ed) && state.pendingFeedback.some((ev) => ev.gazetteId === gaz.id)) {
        await flushFeedback(gaz, ed, 5000);
      }
      return;
    }

    if (e.kind === "result") {
      if (typeof e.value === "string") noticeText = e.value;
      return;
    }

    if (e.kind === "reader") {
      const target = activePreview;
      activePreview = null;
      if (!target) return;
      if (e.action === "save") {
        const anns = e.annotations ?? [];
        try {
          noticeText =
            target.kind === "article"
              ? await saveArticleToZotero(target.article, gaz, anns)
              : target.kind === "listing"
                ? await saveListingToZotero(target.listing, gaz, anns)
                : await saveIssueHighlightsToZotero(target.edition, gaz, anns);
        } catch (err) {
          noticeText = `Couldn't save to Zotero: ${String(err)}`;
        }
      } else if (e.action === "discard") {
        noticeText = "Discarded (not saved to Zotero).";
      }
      return;
    }

    if (e.kind === "chips") {
      if (e.id === "gaz-chips" && e.selected[0]) {
        const nextId = e.selected[0];
        noticeText = null;
        await savePrefs((p) => {
          p.activeGazetteId = nextId;
        });
        return;
      }
      if (e.id.startsWith("filter:") && e.selected[0]) {
        const tabId = e.id.slice(7);
        const chosen = e.selected[0];
        noticeText = null;
        await patchState((s) => {
          s.filters[tabId] = chosen;
        });
        return;
      }
    }

    if (e.kind !== "tap") return;

    if (e.id.startsWith("gaz:")) {
      const nextId = e.id.slice(4);
      if (nextId !== prefs.activeGazetteId) {
        noticeText = null;
        const nextPrefs = await savePrefs((p) => {
          p.activeGazetteId = nextId;
        });
        const nextGaz = activeGazetteOf(nextPrefs);
        const nextRt = runtimeOf(state, nextGaz.id);
        if (nextGaz.url.trim() && !nextRt.fetchedAt) {
          try {
            const { edition } = await fetchEdition(nextGaz, 8000);
            noticeText = `Loaded “${edition.title}” (${edition.dateLine}).`;
          } catch (err) {
            noticeText = `Switched to ${nextGaz.name} (fetch failed: ${String(err)}).`;
          }
        }
      }
      return;
    }

    if (e.id === "read-full-issue") {
      noticeText = null;
      await openFullIssue(ed, gaz, prefs);
      return;
    }

    if (e.id === "back-to-latest") {
      noticeText = null;
      await patchState((s) => {
        patchGazetteRuntime(s, gaz.id, (r) => {
          r.viewingArchiveId = null;
          r.tab = "front";
        });
      });
      return;
    }

    if (e.id === "open-issues") {
      noticeText = null;
      zk.ui.open("issues");
      return;
    }

    if (e.id === "refresh-edition") {
      if (effectiveFeedbackUrl(gaz, ed)) {
        await flushFeedback(gaz, ed, 5000);
      }
      if (gaz.url.trim()) {
        try {
          const { edition, isNew } = await fetchEdition(gaz);
          await patchState((s) => {
            patchGazetteRuntime(s, gaz.id, (r) => {
              r.lastSeenEditionId = edition.id;
              r.viewingArchiveId = null;
            });
          });
          noticeText = isNew
            ? `Loaded “${edition.title}” (${edition.dateLine}).`
            : `Already up to date (${edition.dateLine}).`;
        } catch (err) {
          noticeText = `Refresh failed: ${String(err)}`;
        }
        return;
      }
      const local = await readLocalEdition(gaz);
      if (local) {
        await archiveEdition(gaz.id, local);
        await patchState((s) => {
          patchGazetteRuntime(s, gaz.id, (r) => {
            r.lastSeenEditionId = local.id;
            r.viewingArchiveId = null;
          });
        });
        noticeText = `Reloaded local edition (${local.dateLine}).`;
      } else {
        noticeText = `Using Sample Edition. Set an Edition URL for “${gaz.name}” in Settings ›.`;
      }
      return;
    }

    if (e.id === "open-settings") {
      zk.ui.open("settings");
      return;
    }

    if (e.id.startsWith("tab:")) {
      const tabId = e.id.slice(4);
      noticeText = null;
      await patchState((s) => {
        patchGazetteRuntime(s, gaz.id, (r) => {
          r.tab = tabId;
        });
      });
      return;
    }

    if (e.id.startsWith("wjump:") || e.id.startsWith("njump:")) {
      const parts = e.id.split(":");
      const tabId = parts[parts.length - 1] ?? "front";
      noticeText = null;
      await patchState((s) => {
        patchGazetteRuntime(s, gaz.id, (r) => {
          r.tab = tabId;
        });
      });
      return;
    }

    if (e.id.startsWith("toggle-read:")) {
      const id = e.id.slice(12);
      noticeText = null;
      await patchState((s) => {
        const idx = s.readIds.indexOf(id);
        if (idx >= 0) s.readIds.splice(idx, 1);
        else s.readIds.push(id);
      });
      return;
    }

    if (e.id.startsWith("like:")) {
      const id = e.id.slice(5);
      const article = findArticle(ed, id);
      if (!article) return;
      const { liked, synced } = await toggleArticleLike(article, ed, gaz);
      if (effectiveFeedbackUrl(gaz, ed)) {
        noticeText = liked
          ? synced
            ? `Liked “${short(article.title)}” (synced to server).`
            : `Liked “${short(article.title)}” (queued for server & saved in data/likes.json).`
          : synced
            ? `Removed like from “${short(article.title)}” (synced).`
            : `Removed like from “${short(article.title)}”.`;
      } else {
        noticeText = liked
          ? `Liked “${short(article.title)}” (saved in data/likes.json).`
          : `Removed like from “${short(article.title)}”.`;
      }
      return;
    }

    if (e.id.startsWith("read:") || e.id.startsWith("read-link:") || e.id.startsWith("nread:")) {
      const id = e.id.startsWith("nread:") ? e.id.split(":").slice(2).join(":") : e.id.slice(e.id.indexOf(":") + 1);
      const article = findArticle(ed, id);
      if (!article) return;
      noticeText = null;
      const opened = await openArticlePreview(article, prefs);
      if (opened && prefs.autoMarkRead) {
        await patchState((s) => {
          if (!s.readIds.includes(id)) s.readIds.push(id);
        });
      }
      return;
    }

    if (e.id.startsWith("listing:") || e.id.startsWith("wlisting:") || e.id.startsWith("nlist:")) {
      const parts = e.id.split(":");
      const tabId = e.id.startsWith("wlisting:") ? (parts[2] ?? "") : e.id.startsWith("nlist:") ? "" : (parts[1] ?? "");
      const itemId = e.id.startsWith("wlisting:")
        ? parts.slice(3).join(":")
        : e.id.startsWith("nlist:")
          ? parts.slice(2).join(":")
          : parts.slice(2).join(":");
      const found = findListing(ed, tabId, itemId);
      if (!found) return;
      noticeText = null;
      await openListingPreview(found.item, found.sectionTitle, prefs);
      return;
    }

    if (e.id.startsWith("save:") || e.id.startsWith("nsave:")) {
      const id = e.id.startsWith("nsave:") ? e.id.split(":").slice(2).join(":") : e.id.slice(5);
      const article = findArticle(ed, id);
      if (!article) return;
      try {
        noticeText = await saveArticleToZotero(article, gaz);
      } catch (err) {
        noticeText = `Couldn't save to Zotero: ${String(err)}`;
      }
    }
  },
});

// ───────────────────────────── Issues Archive Screen ─────────────────────────────

interface IssueListItem {
  key: string;
  kind: "latest" | "archive" | "remote" | "drop";
  id: string;
  title: string;
  dateLine: string;
  number?: string;
  meta: string;
  active: boolean;
  archiveEntry?: ArchiveEntry;
  remoteLink?: GazetteArchiveLink;
  dropFile?: string;
}

let issuesStatus: string | null = null;
let cachedIssueList: IssueListItem[] = [];

async function buildIssueList(state: State, prefs: Prefs): Promise<IssueListItem[]> {
  const gaz = activeGazetteOf(prefs);
  const rt = runtimeOf(state, gaz.id);
  const { latestEdition, viewingArchive } = await resolveEdition(state, prefs, gaz);

  const items: IssueListItem[] = [];
  const seenIds = new Set<string>();

  // 1. Latest / current issue first
  seenIds.add(latestEdition.id);
  const latestCount = countArticles(latestEdition);
  items.push({
    key: "latest",
    kind: "latest",
    id: latestEdition.id,
    title: latestEdition.title,
    dateLine: latestEdition.dateLine,
    number: latestEdition.number,
    meta: `${latestCount} article${latestCount === 1 ? "" : "s"} · Latest`,
    active: !viewingArchive,
  });

  // 2. Local archived issues (automatically saved whenever editions are fetched or loaded)
  for (let i = 0; i < rt.archive.length; i++) {
    const a = rt.archive[i]!;
    if (seenIds.has(a.id)) continue;
    seenIds.add(a.id);
    items.push({
      key: `arch:${i}`,
      kind: "archive",
      id: a.id,
      title: a.title,
      dateLine: a.dateLine,
      number: a.number,
      meta: `${a.articleCount} article${a.articleCount === 1 ? "" : "s"} · Saved on Kindle`,
      active: viewingArchive?.id === a.id,
      archiveEntry: a,
    });
  }

  // 3. Server-published remote back-issues (optional `archive` array in Edition JSON)
  const remoteList = latestEdition.archive ?? [];
  for (let i = 0; i < remoteList.length; i++) {
    const r = remoteList[i]!;
    if (seenIds.has(r.id)) continue;
    seenIds.add(r.id);
    items.push({
      key: `rem:${i}`,
      kind: "remote",
      id: r.id,
      title: r.title ?? latestEdition.title,
      dateLine: r.dateLine,
      number: r.number,
      meta: "Online back-issue · Tap to fetch",
      active: false,
      remoteLink: r,
    });
  }

  // 4. Manually dropped back-issues in `data/editions/*.json`
  const drops = await listLocalDropEditions();
  for (let i = 0; i < drops.length; i++) {
    const d = drops[i]!;
    if (seenIds.has(d.edition.id)) continue;
    seenIds.add(d.edition.id);
    const n = countArticles(d.edition);
    items.push({
      key: `drop:${i}`,
      kind: "drop",
      id: d.edition.id,
      title: d.edition.title,
      dateLine: d.edition.dateLine,
      number: d.edition.number,
      meta: `${n} article${n === 1 ? "" : "s"} · Local ${d.file}`,
      active: viewingArchive?.id === d.edition.id,
      dropFile: d.file,
    });
  }

  return items;
}

zk.screen("issues", {
  title: "Issues & Archive",
  render: async () => {
    const [state, prefs] = await Promise.all([loadState(), loadPrefs()]);
    const gaz = activeGazetteOf(prefs);
    const rt = runtimeOf(state, gaz.id);
    cachedIssueList = await buildIssueList(state, prefs);

    return zk.ui.column(
      [
        gazetteSwitcher(prefs),
        zk.ui.row(
          [
            label(`${gaz.name} · ${cachedIssueList.length} Issue${cachedIssueList.length === 1 ? "" : "s"}`),
            rt.archive.length > 1 &&
              zk.ui.text("Clear old", {
                id: "clear-archive",
                width: "auto",
                font: "sans",
                size: "xsmall",
                tone: "secondary",
                lines: 1,
              }),
          ],
          { align: "center" },
        ),
        zk.ui.text(
          "Open any issue directly as a continuous typeset newspaper, or browse its Front Page.",
          { font: "sans", size: "small", tone: "secondary" },
        ),
        ...cachedIssueList.map((item) =>
          zk.ui.box(
            zk.ui.column(
              [
                zk.ui.row(
                  [
                    zk.ui.text([item.number, item.dateLine].filter(Boolean).join(" · "), {
                      font: "sans",
                      size: "small",
                      weight: "bold",
                      lines: 1,
                    }),
                    item.active && pill("ACTIVE"),
                    !item.active && item.kind === "remote" && pill("ONLINE", "auto", "light"),
                  ],
                  { align: "center", gap: "small" },
                ),
                zk.ui.text(item.title, { font: "serif", weight: "bold", size: "body", lines: 2 }),
                zk.ui.text(item.meta, { font: "sans", size: "xsmall", tone: "secondary", lines: 1 }),
                zk.ui.divider(),
                zk.ui.row(
                  [
                    zk.ui.text("Read Full Issue ›", {
                      id: `issue-read:${item.key}`,
                      font: "sans",
                      size: "small",
                      weight: "bold",
                      lines: 1,
                    }),
                    zk.ui.text("Open Front Page ›", {
                      id: `issue-front:${item.key}`,
                      width: "auto",
                      font: "sans",
                      size: "small",
                      weight: "medium",
                      tone: "secondary",
                      lines: 1,
                    }),
                  ],
                  { align: "center", gap: "medium" },
                ),
              ],
              { gap: "xsmall" },
            ),
            {
              border: "thin",
              fill: item.active ? "light" : "none",
              pad: "medium",
              radius: "small",
            },
          ),
        ),
        issuesStatus && zk.ui.notice(issuesStatus),
      ],
      { gap: "small" },
    );
  },
  onEvent: async (e) => {
    const [state, prefs] = await Promise.all([loadState(), loadPrefs()]);
    const gaz = activeGazetteOf(prefs);

    if (e.kind === "open") {
      issuesStatus = null;
      return;
    }

    if (e.kind === "reader") {
      const target = activePreview;
      activePreview = null;
      if (!target || target.kind !== "issue") return;
      if (e.action === "save") {
        try {
          issuesStatus = await saveIssueHighlightsToZotero(target.edition, gaz, e.annotations ?? []);
        } catch (err) {
          issuesStatus = `Couldn't save to Zotero: ${String(err)}`;
        }
      }
      return;
    }

    if (e.kind === "chips" && e.id === "gaz-chips" && e.selected[0]) {
      issuesStatus = null;
      await savePrefs((p) => {
        p.activeGazetteId = e.selected[0]!;
      });
      return;
    }

    if (e.kind !== "tap") return;

    if (e.id.startsWith("gaz:")) {
      issuesStatus = null;
      await savePrefs((p) => {
        p.activeGazetteId = e.id.slice(4);
      });
      return;
    }

    if (e.id === "clear-archive") {
      const rt = runtimeOf(state, gaz.id);
      const keepId = rt.archive[0]?.id;
      const toRemove = rt.archive.slice(1).map((a) => a.file);
      await patchState((s) => {
        patchGazetteRuntime(s, gaz.id, (r) => {
          r.archive = r.archive.slice(0, 1);
          if (r.viewingArchiveId && r.viewingArchiveId !== keepId) r.viewingArchiveId = null;
        });
      });
      for (const f of toRemove) {
        try {
          await zk.files.remove(f);
        } catch {
          // ignore
        }
      }
      issuesStatus = `Removed ${toRemove.length} archived issue${toRemove.length === 1 ? "" : "s"}.`;
      return;
    }

    const loadItemEdition = async (item: IssueListItem): Promise<GazetteEdition | null> => {
      if (item.kind === "latest") {
        const { latestEdition } = await resolveEdition(state, prefs, gaz);
        return latestEdition;
      }
      if (item.kind === "archive" && item.archiveEntry) {
        return readJsonEdition(item.archiveEntry.file);
      }
      if (item.kind === "drop" && item.dropFile) {
        const ed = await readJsonEdition(item.dropFile);
        if (ed) await archiveEdition(gaz.id, ed);
        return ed;
      }
      if (item.kind === "remote" && item.remoteLink) {
        return fetchAndArchiveBackIssue(gaz.id, item.remoteLink);
      }
      return null;
    };

    if (e.id.startsWith("issue-read:")) {
      const key = e.id.slice(11);
      const item = cachedIssueList.find((x) => x.key === key);
      if (!item) return;
      try {
        const ed = await loadItemEdition(item);
        if (!ed) {
          issuesStatus = "Couldn't load that issue.";
          return;
        }
        const titled = gaz.titleOverride.trim() ? { ...ed, title: gaz.titleOverride.trim() } : ed;
        await openFullIssue(titled, gaz, prefs);
      } catch (err) {
        issuesStatus = `Failed to load issue: ${String(err)}`;
      }
      return;
    }

    if (e.id.startsWith("issue-front:")) {
      const key = e.id.slice(12);
      const item = cachedIssueList.find((x) => x.key === key);
      if (!item) return;
      try {
        const ed = await loadItemEdition(item);
        if (!ed) {
          issuesStatus = "Couldn't load that issue.";
          return;
        }
        await patchState((s) => {
          patchGazetteRuntime(s, gaz.id, (r) => {
            r.viewingArchiveId = item.kind === "latest" ? null : ed.id;
            r.tab = "front";
          });
        });
        zk.ui.close(
          item.kind === "latest"
            ? `Showing latest issue (${ed.dateLine}).`
            : `Viewing archived issue (${ed.dateLine}).`,
        );
      } catch (err) {
        issuesStatus = `Failed to load issue: ${String(err)}`;
      }
    }
  },
});

// ───────────────────────────── Settings Screen ─────────────────────────────

interface SettingsDraft {
  savePrompt: "annotated" | "always";
  autoMarkRead: boolean;
  fullIssueButton: boolean;
  likesEnabled: boolean;
  shownWidgets: string[];
  allWidgetIds: string[];
}

let settingsDraft: SettingsDraft | null = null;
let settingsStatus: string | null = null;

function describeSource(g: GazetteSubscription): string {
  if (g.url.trim()) {
    try {
      const u = new URL(g.url);
      return `${u.host}${u.pathname}`;
    } catch {
      return g.url;
    }
  }
  if (g.localFile.trim()) return `Local data/${g.localFile}`;
  return "Sample Edition";
}

zk.screen("settings", {
  title: "Gazette Settings",
  render: async () => {
    const [prefs, state] = await Promise.all([loadPrefs(), loadState()]);
    const gaz = activeGazetteOf(prefs);
    const { edition: ed, latestEdition } = await resolveEdition(state, prefs, gaz);
    const allWidgets = resolveWidgets(ed);
    if (!settingsDraft) {
      const allIds = allWidgets.map((w) => w.id);
      settingsDraft = {
        savePrompt: prefs.savePrompt,
        autoMarkRead: prefs.autoMarkRead,
        fullIssueButton: prefs.fullIssueButton,
        likesEnabled: prefs.likesEnabled,
        allWidgetIds: allIds,
        shownWidgets: allIds.filter((id) => !prefs.hiddenWidgets.includes(id)),
      };
    }
    const d = settingsDraft;
    const rt = runtimeOf(state, gaz.id);
    const archivedIds = new Set(rt.archive.map((a) => a.id));
    const issueCount = Math.max(
      rt.archive.length + (latestEdition.archive ?? []).filter((a) => !archivedIds.has(a.id)).length,
      1,
    );
    const totalLikes = Object.keys(state.likes).length;
    const fbUrl = effectiveFeedbackUrl(gaz, ed);
    const pendingFb = state.pendingFeedback.filter((ev) => ev.gazetteId === gaz.id).length;

    return zk.ui.column(
      [
        zk.ui.box(
          zk.ui.row(
            [
              zk.ui.column(
                [
                  zk.ui.text("Issues & Archive", { font: "serif", weight: "bold", size: "body", lines: 1 }),
                  zk.ui.text(
                    `${issueCount} issue${issueCount === 1 ? "" : "s"} · Browse past editions or read any issue continuously`,
                    { font: "sans", size: "xsmall", tone: "secondary", lines: 1 },
                  ),
                ],
                { gap: "none" },
              ),
              zk.ui.text("Open ›", {
                width: "auto",
                font: "sans",
                size: "small",
                weight: "bold",
                lines: 1,
              }),
            ],
            { align: "center", gap: "medium" },
          ),
          { id: "settings-open-issues", border: "thin", fill: "light", pad: "small", radius: "small" },
        ),
        zk.ui.row(
          [
            label(`Gazettes (${prefs.gazettes.length})`),
            zk.ui.text("+ Add Gazette", {
              id: "add-gazette",
              width: "auto",
              font: "sans",
              size: "small",
              weight: "bold",
              lines: 1,
            }),
          ],
          { align: "center" },
        ),
        zk.ui.text(
          "Keep one Gazette or add more (e.g. Light Reading, Math, Politics). When 2+ exist, a switcher appears at the top.",
          { font: "sans", size: "small", tone: "secondary" },
        ),
        ...prefs.gazettes.map((g) => {
          const isActive = g.id === prefs.activeGazetteId;
          return zk.ui.box(
            zk.ui.row(
              [
                zk.ui.column(
                  [
                    zk.ui.row(
                      [
                        zk.ui.text(g.name, { font: "serif", weight: "bold", size: "body", lines: 1 }),
                        isActive && pill("ACTIVE"),
                      ],
                      { align: "center", gap: "small" },
                    ),
                    zk.ui.text(describeSource(g), { font: "sans", size: "xsmall", tone: "secondary", lines: 1 }),
                  ],
                  { gap: "none" },
                ),
                !isActive &&
                  zk.ui.text("Use", {
                    id: `use-gaz:${g.id}`,
                    width: "auto",
                    font: "sans",
                    size: "small",
                    weight: "medium",
                    lines: 1,
                  }),
                zk.ui.text("Edit ›", {
                  id: `edit-gaz:${g.id}`,
                  width: "auto",
                  font: "sans",
                  size: "small",
                  weight: "bold",
                  lines: 1,
                }),
              ],
              { align: "center", gap: "medium" },
            ),
            {
              border: "thin",
              fill: isActive ? "light" : "none",
              pad: "small",
              radius: "small",
            },
          );
        }),
        zk.ui.divider(),
        label("Continuous full-issue button in masthead"),
        zk.ui.chips({
          id: "full-issue-opt",
          select: "one",
          chips: [
            { id: "off", title: "Hidden (default)" },
            { id: "on", title: "Show Read Full Issue ›" },
          ],
          selected: [d.fullIssueButton ? "on" : "off"],
        }),
        label("Marking articles as read"),
        zk.ui.chips({
          id: "mark-read",
          select: "one",
          chips: [
            { id: "auto", title: "Automatic on open (default)" },
            { id: "manual", title: "Manual (tap ✓ Read)" },
          ],
          selected: [d.autoMarkRead ? "auto" : "manual"],
        }),
        label("Article likes (♡) & server recommendations"),
        zk.ui.chips({
          id: "likes-opt",
          select: "one",
          chips: [
            { id: "off", title: "Off (default)" },
            { id: "on", title: "Show ♡ Like button" },
          ],
          selected: [d.likesEnabled ? "on" : "off"],
        }),
        (d.likesEnabled || Boolean(fbUrl) || totalLikes > 0) &&
          zk.ui.row(
            [
              zk.ui.text(
                `${totalLikes} liked · exported to data/likes.json${
                  fbUrl ? ` · ${pendingFb} pending server sync` : " (set Feedback URL in Edit › to POST to a server)"
                }`,
                { font: "sans", size: "xsmall", tone: "secondary" },
              ),
              Boolean(fbUrl) &&
                zk.ui.text("Sync likes ›", {
                  id: "sync-likes-now",
                  width: "auto",
                  font: "sans",
                  size: "xsmall",
                  weight: "bold",
                  lines: 1,
                }),
            ],
            { align: "center", gap: "small" },
          ),
        label("When closing a previewed article or issue"),
        zk.ui.chips({
          id: "prompt",
          select: "one",
          chips: [
            { id: "annotated", title: "Ask only if highlighted" },
            { id: "always", title: "Always ask Save or Discard" },
          ],
          selected: [d.savePrompt],
        }),
        allWidgets.length > 0 && label("Front Page Widgets (tap to toggle)"),
        allWidgets.length > 0 &&
          zk.ui.chips({
            id: "widgets",
            select: "many",
            chips: allWidgets.map((w) => ({ id: w.id, title: widgetLabel(w) })),
            selected: d.shownWidgets,
          }),
        zk.ui.buttons([
          { id: "save-settings", title: "Save Settings", primary: true },
          { id: "reset-all", title: "Reset" },
        ]),
        settingsStatus && zk.ui.notice(settingsStatus),
      ],
      { gap: "small" },
    );
  },
  onEvent: async (e) => {
    if (e.kind === "open") {
      settingsDraft = null;
      settingsStatus = null;
      return;
    }
    if (e.kind === "result") {
      settingsDraft = null;
      if (typeof e.value === "string") settingsStatus = e.value;
      return;
    }
    if (!settingsDraft) return;
    if (e.kind === "chips") {
      if (e.id === "prompt" && e.selected[0]) {
        settingsDraft.savePrompt = e.selected[0] === "always" ? "always" : "annotated";
      } else if (e.id === "mark-read" && e.selected[0]) {
        settingsDraft.autoMarkRead = e.selected[0] === "auto";
      } else if (e.id === "full-issue-opt" && e.selected[0]) {
        settingsDraft.fullIssueButton = e.selected[0] === "on";
      } else if (e.id === "likes-opt" && e.selected[0]) {
        settingsDraft.likesEnabled = e.selected[0] === "on";
      } else if (e.id === "widgets") {
        settingsDraft.shownWidgets = e.selected;
      }
      return;
    }
    if (e.kind !== "tap") return;

    if (e.id === "settings-open-issues") {
      zk.ui.open("issues");
      return;
    }
    if (e.id === "sync-likes-now") {
      const [prefs, state] = await Promise.all([loadPrefs(), loadState()]);
      const gaz = activeGazetteOf(prefs);
      const { edition: ed } = await resolveEdition(state, prefs, gaz);
      const res = await flushFeedback(gaz, ed, 10000);
      settingsStatus = res.ok
        ? res.sent > 0
          ? `Synced ${res.sent} like event${res.sent === 1 ? "" : "s"} to server.`
          : "All likes are already synced."
        : `Like sync failed: ${res.error ?? "network error"}`;
      return;
    }
    if (e.id === "add-gazette") {
      zk.ui.open("edit-gazette", { mode: "add" });
      return;
    }
    if (e.id.startsWith("edit-gaz:")) {
      zk.ui.open("edit-gazette", { mode: "edit", id: e.id.slice(9) });
      return;
    }
    if (e.id.startsWith("use-gaz:")) {
      const id = e.id.slice(8);
      await savePrefs((p) => {
        p.activeGazetteId = id;
      });
      settingsDraft = null;
      settingsStatus = "Switched active Gazette.";
      return;
    }
    if (e.id === "save-settings") {
      const d = settingsDraft;
      const hidden = d.allWidgetIds.filter((id) => !d.shownWidgets.includes(id));
      await savePrefs((p) => {
        p.savePrompt = d.savePrompt;
        p.autoMarkRead = d.autoMarkRead;
        p.fullIssueButton = d.fullIssueButton;
        p.likesEnabled = d.likesEnabled;
        p.hiddenWidgets = hidden;
      });
      zk.ui.close("Settings saved.");
      return;
    }
    if (e.id === "reset-all") {
      await patchState((s) => {
        s.cached = null;
        s.fetchedAt = null;
        s.tab = "front";
        s.byGazette = {};
      });
      await savePrefs((p) => {
        p.gazettes = [
          {
            id: "default",
            name: "Gazette",
            url: "",
            localFile: "edition.json",
            titleOverride: "",
            tags: ["gazette"],
            feedbackUrl: "",
            feedbackToken: "",
          },
        ];
        p.activeGazetteId = "default";
        p.autoMarkRead = true;
        p.fullIssueButton = false;
        p.likesEnabled = false;
        p.hiddenWidgets = [];
      });
      zk.ui.close("Reset Gazette sources & widgets.");
    }
  },
});

// ───────────────────────────── Add / Edit Gazette Screen ─────────────────────────────

interface EditGazetteDraft {
  mode: "add" | "edit";
  originalId: string;
  name: string;
  url: string;
  localFile: string;
  titleOverride: string;
  tagsText: string;
  feedbackUrl: string;
  feedbackToken: string;
}

let editDraft: EditGazetteDraft | null = null;
let editStatus: string | null = null;

zk.screen<{ mode?: "add" | "edit"; id?: string }>("edit-gazette", {
  title: "Configure Gazette",
  render: async () => {
    const prefs = await loadPrefs();
    const d = editDraft ?? {
      mode: "add" as const,
      originalId: "",
      name: "",
      url: "",
      localFile: "",
      titleOverride: "",
      tagsText: "gazette",
      feedbackUrl: "",
      feedbackToken: "",
    };
    const canDelete = d.mode === "edit" && prefs.gazettes.length > 1;
    const buttons = [
      { id: "eg-save-fetch", title: "Save & Fetch", primary: true },
      { id: "eg-save", title: "Save" },
      ...(canDelete ? [{ id: "eg-delete", title: "Remove" }] : []),
    ];

    return zk.ui.column(
      [
        label(d.mode === "add" ? "Add a New Gazette" : "Edit Gazette"),
        zk.ui.field({
          id: "eg-name",
          label: "Short name (shown in switcher)",
          placeholder: "e.g. Light Reading, Math, Politics",
          value: d.name,
        }),
        zk.ui.field({
          id: "eg-url",
          label: "Edition JSON URL (https://…)",
          placeholder: "https://example.com/gazette/math.json",
          value: d.url,
        }),
        zk.ui.field({
          id: "eg-local",
          label: "Local drop file in data/ (optional)",
          placeholder: "edition.json or math.json",
          value: d.localFile,
        }),
        zk.ui.field({
          id: "eg-title",
          label: "Masthead override (optional)",
          placeholder: "Leave blank to use the edition's title",
          value: d.titleOverride,
        }),
        zk.ui.field({
          id: "eg-tags",
          label: "Zotero tags when saving (comma-separated)",
          placeholder: "gazette, math",
          value: d.tagsText,
        }),
        zk.ui.field({
          id: "eg-feedback-url",
          label: "Likes feedback POST URL (optional, https://…)",
          placeholder: "https://example.com/gazette/likes",
          value: d.feedbackUrl,
        }),
        zk.ui.field({
          id: "eg-feedback-token",
          label: "Feedback Bearer token (optional)",
          placeholder: "Leave blank if endpoint needs no auth",
          value: d.feedbackToken,
        }),
        zk.ui.buttons(buttons),
        editStatus && zk.ui.notice(editStatus),
      ],
      { gap: "small" },
    );
  },
  onEvent: async (e, params) => {
    const prefs = await loadPrefs();

    if (e.kind === "open") {
      editStatus = null;
      if (params?.mode === "edit" && params.id) {
        const existing = prefs.gazettes.find((g) => g.id === params.id);
        if (existing) {
          editDraft = {
            mode: "edit",
            originalId: existing.id,
            name: existing.name,
            url: existing.url,
            localFile: existing.localFile,
            titleOverride: existing.titleOverride,
            tagsText: existing.tags.join(", "),
            feedbackUrl: existing.feedbackUrl,
            feedbackToken: existing.feedbackToken,
          };
          return;
        }
      }
      editDraft = {
        mode: "add",
        originalId: "",
        name: "",
        url: "",
        localFile: "",
        titleOverride: "",
        tagsText: "gazette",
        feedbackUrl: "",
        feedbackToken: "",
      };
      return;
    }

    if (!editDraft) return;

    if (e.kind === "change") {
      if (e.id === "eg-name") editDraft.name = e.text;
      if (e.id === "eg-url") editDraft.url = e.text;
      if (e.id === "eg-local") editDraft.localFile = e.text;
      if (e.id === "eg-title") editDraft.titleOverride = e.text;
      if (e.id === "eg-tags") editDraft.tagsText = e.text;
      if (e.id === "eg-feedback-url") editDraft.feedbackUrl = e.text;
      if (e.id === "eg-feedback-token") editDraft.feedbackToken = e.text;
      return;
    }

    if (e.kind !== "tap") return;

    if (e.id === "eg-delete") {
      if (prefs.gazettes.length <= 1) return;
      const goneId = editDraft.originalId;
      await savePrefs((p) => {
        p.gazettes = p.gazettes.filter((g) => g.id !== goneId);
        if (p.activeGazetteId === goneId) p.activeGazetteId = p.gazettes[0]!.id;
      });
      await patchState((s) => {
        delete s.byGazette[goneId];
      });
      zk.ui.close("Removed Gazette.");
      return;
    }

    const persistEntry = async (): Promise<GazetteSubscription> => {
      const d = editDraft!;
      const name = d.name.trim() || d.titleOverride.trim() || "Gazette";
      const tags = d.tagsText
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const cleanTags = tags.length ? tags : ["gazette"];
      let savedId = d.originalId;
      const updated = await savePrefs((p) => {
        if (d.mode === "edit") {
          const target = p.gazettes.find((g) => g.id === d.originalId);
          if (target) {
            target.name = name;
            target.url = d.url.trim();
            target.localFile = d.localFile.trim();
            target.titleOverride = d.titleOverride.trim();
            target.tags = cleanTags;
            target.feedbackUrl = d.feedbackUrl.trim();
            target.feedbackToken = d.feedbackToken.trim();
            p.activeGazetteId = target.id;
            return;
          }
        }
        const base = slugify(name, `gaz-${p.gazettes.length + 1}`);
        let id = base;
        let n = 2;
        while (p.gazettes.some((g) => g.id === id)) id = `${base}-${n++}`;
        savedId = id;
        p.gazettes.push({
          id,
          name,
          url: d.url.trim(),
          localFile: d.localFile.trim(),
          titleOverride: d.titleOverride.trim(),
          tags: cleanTags,
          feedbackUrl: d.feedbackUrl.trim(),
          feedbackToken: d.feedbackToken.trim(),
        });
        p.activeGazetteId = id;
      });
      return updated.gazettes.find((g) => g.id === savedId) ?? activeGazetteOf(updated);
    };

    if (e.id === "eg-save") {
      const saved = await persistEntry();
      zk.ui.close(`Saved “${saved.name}”.`);
      return;
    }

    if (e.id === "eg-save-fetch") {
      const saved = await persistEntry();
      if (!saved.url) {
        const local = await readLocalEdition(saved);
        if (local) await archiveEdition(saved.id, local);
        zk.ui.close(`Saved “${saved.name}”${local ? ` (${local.dateLine})` : ""}.`);
        return;
      }
      try {
        const { edition } = await fetchEdition(saved);
        zk.ui.close(`Loaded “${edition.title}” (${edition.dateLine}).`);
      } catch (err) {
        editStatus = `Saved, but fetch failed: ${String(err)}`;
      }
    }
  },
});
