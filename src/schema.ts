// Gazette Edition JSON schema (edition: 1) — modular, widget-driven daily newspaper.
//
// Any user can compose their own newspaper by generating a single JSON file with:
//   - Masthead metadata (`title`, `dateLine`, `city`, `weather`, `subtitle`)
//   - Optional `widgets` on the Front Page rail (any mix or order of `weather`, `agenda`,
//     `listings`, `facts`, `note`, `quote` — or `[]` for an articles-only broadsheet!)
//   - Customizable `tabs` (`articles`, `listings`, `agenda`, `briefs`)

export interface GazetteArticle {
  id: string;
  title: string;
  kicker?: string;
  source?: string;
  author?: string;
  date?: string;
  url?: string;
  /** Optional HTTPS PDF or EPUB URL opened natively via `zk.reader.open({ url, title, save })`. */
  pdfUrl?: string;
  /** Optional local PDF or EPUB path inside Gazette's `data/` folder (e.g. "pdfs/paper.pdf"), opened offline via `zk.reader.open({ file, title, save })`. */
  pdfFile?: string;
  /** Optional explicit format hint ("html" | "pdf" | "epub"); inferred automatically from `pdfFile`/`pdfUrl`/`url`. */
  format?: "html" | "pdf" | "epub";
  readTime?: string;
  isNew?: boolean;
  lead?: boolean;
  summary?: string;
  whyNote?: string;
  tags?: string[];
  /** Full HTML opened in zk.reader.open Preview mode (scripts stripped by the app). */
  html?: string;
}

export interface GazetteListing {
  id: string;
  title: string;
  when: string;
  venue: string;
  /** Filter chip label (e.g. venue, city, topic). */
  category?: string;
  subtitle?: string;
  meta?: string;
  summary?: string;
  note?: string;
  isNew?: boolean;
  url?: string;
  /** Optional HTTPS PDF/EPUB program URL opened natively via `zk.reader.open({ url, title, save })`. */
  pdfUrl?: string;
  /** Optional local PDF/EPUB program path inside Gazette's `data/` folder. */
  pdfFile?: string;
  details?: { label: string; value: string }[];
  /** Optional full HTML program/detail sheet; auto-generated if omitted. */
  html?: string;
}

export interface GazetteAgendaItem {
  time: string;
  title: string;
  place?: string;
  day?: string;
  note?: string;
}

export interface GazetteForecastDay {
  day: string;
  temp: string;
  desc: string;
}

export interface GazetteBrief {
  id: string;
  kicker?: string;
  title: string;
  bullets: string[];
  note?: string;
}

export type GazetteWidget =
  | {
      id: string;
      kind: "agenda";
      title?: string;
      tabId?: string;
      today: GazetteAgendaItem[];
      upcoming?: GazetteAgendaItem[];
      maxToday?: number;
      maxUpcoming?: number;
    }
  | {
      id: string;
      kind: "listings";
      title?: string;
      tabId?: string;
      items: GazetteListing[];
      maxItems?: number;
    }
  | {
      id: string;
      kind: "weather";
      title?: string;
      location?: string;
      current?: string;
      summary?: string;
      days?: GazetteForecastDay[];
    }
  | {
      id: string;
      kind: "facts";
      title?: string;
      tone?: "plain" | "light";
      items: { label: string; value: string; note?: string }[];
    }
  | {
      id: string;
      kind: "note";
      title?: string;
      tone?: "plain" | "light";
      body: string;
      footer?: string;
    }
  | {
      id: string;
      kind: "quote";
      title?: string;
      text: string;
      source?: string;
    }
  | {
      id: string;
      kind: "custom";
      title?: string;
      node: GazetteNode;
    };

export type GazetteTab =
  | {
      id: string;
      title: string;
      kind: "articles";
      heading?: string;
      items: GazetteArticle[];
    }
  | {
      id: string;
      title: string;
      kind: "listings";
      heading?: string;
      railTitle?: string;
      items: GazetteListing[];
    }
  | {
      id: string;
      title: string;
      kind: "agenda";
      todayTitle?: string;
      upcomingTitle?: string;
      forecastTitle?: string;
      sourceNote?: string;
      today: GazetteAgendaItem[];
      upcoming?: GazetteAgendaItem[];
      forecast?: GazetteForecastDay[];
    }
  | {
      id: string;
      title: string;
      kind: "briefs";
      heading?: string;
      items: GazetteBrief[];
    }
  | {
      id: string;
      title: string;
      kind: "custom";
      blocks: GazetteNode[];
    };

export type GazetteNode =
  | { kind: "column"; gap?: zk.ui.Gap; width?: zk.ui.Width; children: GazetteNode[] }
  | { kind: "row"; gap?: zk.ui.Gap; align?: zk.ui.RowAlign; width?: zk.ui.Width; children: GazetteNode[] }
  | {
      kind: "box";
      border?: zk.ui.Border;
      fill?: zk.ui.Fill;
      pad?: zk.ui.Gap;
      radius?: zk.ui.Radius;
      width?: zk.ui.Width;
      openArticle?: string;
      openListing?: string;
      openTab?: string;
      child: GazetteNode;
    }
  | {
      kind: "text";
      text: string;
      style?: zk.ui.TextStyle;
      font?: zk.ui.TextOptions["font"];
      weight?: zk.ui.TextOptions["weight"];
      size?: zk.ui.TextOptions["size"];
      tone?: zk.ui.TextOptions["tone"];
      align?: zk.ui.TextOptions["align"];
      caps?: boolean;
      italic?: boolean;
      lines?: number;
      width?: zk.ui.Width;
      openArticle?: string;
      openListing?: string;
      openTab?: string;
      saveArticle?: string;
    }
  | { kind: "pill"; text: string; width?: zk.ui.Percent; tone?: "ink" | "light" }
  | { kind: "divider" }
  | { kind: "space" }
  | { kind: "spacer" }
  | { kind: "notice"; text: string }
  | { kind: "quote"; text: string; source?: string }
  | { kind: "widget"; widgetId: string }
  | { kind: "article"; articleId: string; variant?: "lead" | "dispatch" };

export interface GazetteArchiveLink {
  id: string;
  title?: string;
  dateLine: string;
  number?: string;
  url: string;
}

export interface GazetteEdition {
  edition?: number;
  /** Unique edition stamp (e.g. "2026-11-26"); used to detect fresh editions in background refresh. */
  id: string;
  title: string;
  number?: string;
  city?: string;
  dateLine: string;
  subtitle?: string;
  weather?: string;
  quote?: { text: string; source?: string };
  /**
   * Optional ordered list of Front Page sidebar widgets.
   * - Omit (`undefined`) to auto-compose a sensible rail from `tabs` + `quote`.
   * - Pass `[]` for an articles-only broadsheet with no sidebar!
   */
  widgets?: GazetteWidget[];
  /**
   * Optional server-side Front Page layout template (portrait & optional landscape override).
   * When present, Gazette renders this declarative block tree instead of the built-in Front Page,
   * so users can redecorate their newspaper purely on the server side!
   */
  layout?: {
    portrait?: GazetteNode;
    landscape?: GazetteNode;
    compact?: GazetteNode;
  };
  /** Optional list of past issues hosted by the server for the Issues archive screen. */
  archive?: GazetteArchiveLink[];
  /** Optional server hint: show the `Read Full Issue ›` button in the masthead for this edition. */
  fullIssue?: boolean;
  /** Optional HTTPS endpoint where Gazette POSTs article like/unlike feedback events. */
  feedbackUrl?: string;
  tabs: GazetteTab[];
}

export function escapeHtml(s: string): string {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function parseWidget(raw: unknown, idx: number): GazetteWidget | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const w = raw as Record<string, unknown>;
  const id = typeof w.id === "string" && w.id.trim() ? w.id.trim() : `widget-${idx + 1}`;
  const title = typeof w.title === "string" ? w.title : undefined;
  const tone = w.tone === "light" ? "light" : "plain";
  switch (w.kind) {
    case "agenda":
      return {
        id,
        kind: "agenda",
        title,
        tabId: typeof w.tabId === "string" ? w.tabId : undefined,
        today: Array.isArray(w.today) ? (w.today as GazetteAgendaItem[]) : [],
        upcoming: Array.isArray(w.upcoming) ? (w.upcoming as GazetteAgendaItem[]) : [],
        maxToday: typeof w.maxToday === "number" ? w.maxToday : undefined,
        maxUpcoming: typeof w.maxUpcoming === "number" ? w.maxUpcoming : undefined,
      };
    case "listings":
      return {
        id,
        kind: "listings",
        title,
        tabId: typeof w.tabId === "string" ? w.tabId : undefined,
        items: Array.isArray(w.items) ? (w.items as GazetteListing[]) : [],
        maxItems: typeof w.maxItems === "number" ? w.maxItems : undefined,
      };
    case "weather":
      return {
        id,
        kind: "weather",
        title,
        location: typeof w.location === "string" ? w.location : undefined,
        current: typeof w.current === "string" ? w.current : undefined,
        summary: typeof w.summary === "string" ? w.summary : undefined,
        days: Array.isArray(w.days) ? (w.days as GazetteForecastDay[]) : [],
      };
    case "facts":
      return {
        id,
        kind: "facts",
        title,
        tone,
        items: Array.isArray(w.items)
          ? (w.items as { label: string; value: string; note?: string }[]).filter(
              (x) => x && typeof x.label === "string" && typeof x.value === "string",
            )
          : [],
      };
    case "note":
      if (typeof w.body !== "string") return null;
      return {
        id,
        kind: "note",
        title,
        tone,
        body: w.body,
        footer: typeof w.footer === "string" ? w.footer : undefined,
      };
    case "quote":
      if (typeof w.text !== "string") return null;
      return {
        id,
        kind: "quote",
        title,
        text: w.text,
        source: typeof w.source === "string" ? w.source : undefined,
      };
    case "custom":
      if (!w.node || typeof w.node !== "object" || Array.isArray(w.node)) return null;
      return {
        id,
        kind: "custom",
        title,
        node: w.node as GazetteNode,
      };
    default:
      return null;
  }
}

/** Validates and normalizes an untrusted JSON payload into a GazetteEdition, or throws an Error. */
export function parseEdition(raw: unknown): GazetteEdition {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Edition JSON must be an object");
  }
  const o = raw as Record<string, unknown>;
  const title = typeof o.title === "string" && o.title.trim() ? o.title.trim() : "THE GAZETTE";
  const dateLine = typeof o.dateLine === "string" && o.dateLine.trim() ? o.dateLine.trim() : new Date().toISOString().slice(0, 10);
  const id = typeof o.id === "string" && o.id.trim() ? o.id.trim() : `${title}:${dateLine}`;
  if (!Array.isArray(o.tabs) || o.tabs.length === 0) {
    throw new Error("Edition JSON must have a non-empty `tabs` array");
  }
  const tabs: GazetteTab[] = [];
  for (const t of o.tabs) {
    if (!t || typeof t !== "object" || Array.isArray(t)) continue;
    const tab = t as Record<string, unknown>;
    const tabId = typeof tab.id === "string" && tab.id.trim() ? tab.id.trim() : `tab-${tabs.length + 1}`;
    const tabTitle = typeof tab.title === "string" && tab.title.trim() ? tab.title.trim() : tabId;
    const kind = tab.kind;
    if (kind === "articles" && Array.isArray(tab.items)) {
      tabs.push({
        id: tabId,
        title: tabTitle,
        kind: "articles",
        heading: typeof tab.heading === "string" ? tab.heading : undefined,
        items: tab.items.filter((x): x is GazetteArticle => Boolean(x && typeof x === "object" && typeof (x as GazetteArticle).title === "string")),
      });
    } else if (kind === "listings" && Array.isArray(tab.items)) {
      tabs.push({
        id: tabId,
        title: tabTitle,
        kind: "listings",
        heading: typeof tab.heading === "string" ? tab.heading : undefined,
        railTitle: typeof tab.railTitle === "string" ? tab.railTitle : undefined,
        items: tab.items.filter((x): x is GazetteListing => Boolean(x && typeof x === "object" && typeof (x as GazetteListing).title === "string")),
      });
    } else if (kind === "agenda") {
      tabs.push({
        id: tabId,
        title: tabTitle,
        kind: "agenda",
        todayTitle: typeof tab.todayTitle === "string" ? tab.todayTitle : undefined,
        upcomingTitle: typeof tab.upcomingTitle === "string" ? tab.upcomingTitle : undefined,
        forecastTitle: typeof tab.forecastTitle === "string" ? tab.forecastTitle : undefined,
        sourceNote: typeof tab.sourceNote === "string" ? tab.sourceNote : undefined,
        today: Array.isArray(tab.today) ? (tab.today as GazetteAgendaItem[]) : [],
        upcoming: Array.isArray(tab.upcoming) ? (tab.upcoming as GazetteAgendaItem[]) : [],
        forecast: Array.isArray(tab.forecast) ? (tab.forecast as GazetteForecastDay[]) : [],
      });
    } else if (kind === "briefs" && Array.isArray(tab.items)) {
      tabs.push({
        id: tabId,
        title: tabTitle,
        kind: "briefs",
        heading: typeof tab.heading === "string" ? tab.heading : undefined,
        items: tab.items as GazetteBrief[],
      });
    } else if (kind === "custom" && Array.isArray(tab.blocks)) {
      tabs.push({
        id: tabId,
        title: tabTitle,
        kind: "custom",
        blocks: tab.blocks.filter((x): x is GazetteNode => Boolean(x && typeof x === "object" && !Array.isArray(x))),
      });
    }
  }
  if (tabs.length === 0) throw new Error("Edition JSON contains no supported tabs");
  const quote =
    o.quote && typeof o.quote === "object" && typeof (o.quote as { text?: unknown }).text === "string"
      ? {
          text: (o.quote as { text: string }).text,
          source: typeof (o.quote as { source?: unknown }).source === "string" ? (o.quote as { source: string }).source : undefined,
        }
      : undefined;
  const widgets = Array.isArray(o.widgets)
    ? o.widgets.map((w, i) => parseWidget(w, i)).filter((w): w is GazetteWidget => w !== null)
    : undefined;
  const rawLayout = o.layout && typeof o.layout === "object" && !Array.isArray(o.layout) ? (o.layout as Record<string, unknown>) : null;
  const layout = rawLayout
    ? {
        portrait: rawLayout.portrait && typeof rawLayout.portrait === "object" ? (rawLayout.portrait as GazetteNode) : undefined,
        landscape: rawLayout.landscape && typeof rawLayout.landscape === "object" ? (rawLayout.landscape as GazetteNode) : undefined,
        compact: rawLayout.compact && typeof rawLayout.compact === "object" ? (rawLayout.compact as GazetteNode) : undefined,
      }
    : undefined;
  const archive = Array.isArray(o.archive)
    ? o.archive
        .map((rawItem, idx): GazetteArchiveLink | null => {
          if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) return null;
          const a = rawItem as Record<string, unknown>;
          if (typeof a.url !== "string" || !a.url.trim()) return null;
          const aDate = typeof a.dateLine === "string" && a.dateLine.trim() ? a.dateLine.trim() : `Issue ${idx + 1}`;
          const aId = typeof a.id === "string" && a.id.trim() ? a.id.trim() : aDate;
          return {
            id: aId,
            title: typeof a.title === "string" && a.title.trim() ? a.title.trim() : undefined,
            dateLine: aDate,
            number: typeof a.number === "string" && a.number.trim() ? a.number.trim() : undefined,
            url: a.url.trim(),
          };
        })
        .filter((x): x is GazetteArchiveLink => x !== null)
    : undefined;
  return {
    edition: typeof o.edition === "number" ? o.edition : 1,
    id,
    title,
    number: typeof o.number === "string" ? o.number : undefined,
    city: typeof o.city === "string" ? o.city : undefined,
    dateLine,
    subtitle: typeof o.subtitle === "string" ? o.subtitle : undefined,
    weather: typeof o.weather === "string" ? o.weather : undefined,
    quote,
    widgets,
    layout,
    archive,
    fullIssue: typeof o.fullIssue === "boolean" ? o.fullIssue : undefined,
    feedbackUrl: typeof o.feedbackUrl === "string" && o.feedbackUrl.trim() ? o.feedbackUrl.trim() : undefined,
    tabs,
  };
}

/** Resolves the Front Page widgets: explicit `edition.widgets` if supplied, else auto-derived from tabs + quote. */
export function resolveWidgets(ed: GazetteEdition): GazetteWidget[] {
  if (ed.widgets !== undefined) return ed.widgets;
  const out: GazetteWidget[] = [];
  const agenda = ed.tabs.find((t): t is Extract<GazetteTab, { kind: "agenda" }> => t.kind === "agenda");
  const listings = ed.tabs.find((t): t is Extract<GazetteTab, { kind: "listings" }> => t.kind === "listings");
  if (agenda) {
    out.push({
      id: `agenda:${agenda.id}`,
      kind: "agenda",
      title: agenda.todayTitle ?? agenda.title,
      tabId: agenda.id,
      today: agenda.today,
      upcoming: agenda.upcoming,
    });
    if ((agenda.forecast?.length ?? 0) > 0 && !listings) {
      out.push({
        id: `weather:${agenda.id}`,
        kind: "weather",
        title: agenda.forecastTitle ?? "Weather",
        location: ed.city,
        current: ed.weather,
        days: agenda.forecast,
      });
    }
  }
  if (listings) {
    out.push({
      id: `listings:${listings.id}`,
      kind: "listings",
      title: listings.railTitle ?? listings.title,
      tabId: listings.id,
      items: listings.items,
    });
  }
  if (ed.quote) {
    out.push({
      id: "quote",
      kind: "quote",
      title: "Epigraph",
      text: ed.quote.text,
      source: ed.quote.source,
    });
  }
  return out;
}

export function widgetLabel(w: GazetteWidget): string {
  if (w.title) return w.title;
  switch (w.kind) {
    case "agenda":
      return "Agenda";
    case "listings":
      return "Watch";
    case "weather":
      return "Weather";
    case "facts":
      return "At a Glance";
    case "note":
      return "Daily Note";
    case "quote":
      return "Epigraph";
    case "custom":
      return "Widget";
  }
}

export type GazetteDocTarget =
  | { kind: "file"; file: string; format: "pdf" | "epub" }
  | { kind: "url"; url: string; format: "pdf" | "epub" };

function inferBinaryFormat(pathOrUrl: string, hint?: string): "pdf" | "epub" {
  if (hint === "epub" || /\.epub(?:[?#]|$)/i.test(pathOrUrl)) return "epub";
  return "pdf";
}

function looksDirectDocUrl(url: string): "pdf" | "epub" | null {
  if (/\.epub(?:[?#]|$)/i.test(url)) return "epub";
  if (/\.pdf(?:[?#]|$)/i.test(url) || /\/pdf\/[^/?#]+(?:[?#]|$)/i.test(url)) return "pdf";
  return null;
}

/** Resolves a PDF/EPUB open target for an article, or null when it should open as HTML. */
export function articleDocTarget(a: GazetteArticle): GazetteDocTarget | null {
  const file = typeof a.pdfFile === "string" ? a.pdfFile.trim() : "";
  if (file) return { kind: "file", file, format: inferBinaryFormat(file, a.format) };
  const pdfUrl = typeof a.pdfUrl === "string" ? a.pdfUrl.trim() : "";
  if (pdfUrl) return { kind: "url", url: pdfUrl, format: inferBinaryFormat(pdfUrl, a.format) };
  if (!a.html?.trim() && typeof a.url === "string" && a.url.trim()) {
    const u = a.url.trim();
    if (a.format === "pdf" || a.format === "epub") return { kind: "url", url: u, format: a.format };
    const inferred = looksDirectDocUrl(u);
    if (inferred) return { kind: "url", url: u, format: inferred };
  }
  return null;
}

/** Resolves an optional PDF/EPUB open target for a listing (e.g. concert program booklet). */
export function listingDocTarget(l: GazetteListing): GazetteDocTarget | null {
  const file = typeof l.pdfFile === "string" ? l.pdfFile.trim() : "";
  if (file) return { kind: "file", file, format: inferBinaryFormat(file) };
  const pdfUrl = typeof l.pdfUrl === "string" ? l.pdfUrl.trim() : "";
  if (pdfUrl) return { kind: "url", url: pdfUrl, format: inferBinaryFormat(pdfUrl) };
  return null;
}

/** Badge label ("PDF" | "EPUB") for non-HTML articles, or null for standard HTML reads. */
export function articleFormatBadge(a: GazetteArticle): "PDF" | "EPUB" | null {
  const t = articleDocTarget(a);
  return t ? (t.format === "epub" ? "EPUB" : "PDF") : null;
}

/** Fallback HTML when an article only provides plain summary/whyNote instead of full HTML. */
export function articleToHtml(a: GazetteArticle): string {
  if (a.html && a.html.trim()) return a.html;
  const meta = [a.author ? `By ${a.author}` : "", a.source ?? "", a.readTime ?? "", a.date ?? ""].filter(Boolean).join(" · ");
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  body { font-family: Georgia, serif; line-height: 1.55; margin: 0 5%; color: #111; }
  .kicker { font-family: sans-serif; font-size: 0.72em; letter-spacing: 0.14em; text-transform: uppercase; color: #555; margin-top: 1.2em; margin-bottom: 0.4em; }
  h1 { font-size: 1.7em; line-height: 1.18; margin: 0 0 0.45em 0; }
  .byline { font-family: sans-serif; font-size: 0.82em; color: #555; border-bottom: 1px solid #bbb; padding-bottom: 0.8em; margin-bottom: 1.2em; }
  .note { font-style: italic; border-left: 3px solid #222; padding-left: 0.9em; margin-top: 1.2em; color: #333; }
</style>
</head>
<body>
  ${a.kicker ? `<div class="kicker">${escapeHtml(a.kicker)}</div>` : ""}
  <h1>${escapeHtml(a.title)}</h1>
  ${meta ? `<div class="byline">${escapeHtml(meta)}</div>` : ""}
  ${a.summary ? `<p>${escapeHtml(a.summary)}</p>` : ""}
  ${a.whyNote ? `<p class="note">${escapeHtml(a.whyNote)}</p>` : ""}
</body>
</html>`;
}

/** Formats a listing item as a clean printable program / detail sheet for Preview mode. */
export function listingToHtml(c: GazetteListing, sectionTitle: string): string {
  if (c.html && c.html.trim()) return c.html;
  const detailRows = [
    { label: "When", value: c.when },
    { label: "Venue", value: c.venue },
    ...(c.subtitle ? [{ label: "Featured", value: c.subtitle }] : []),
    ...(c.meta ? [{ label: "Details", value: c.meta }] : []),
    ...(c.details ?? []),
  ];
  const cardHtml = detailRows
    .map((d) => `<strong>${escapeHtml(d.label)}:</strong> ${escapeHtml(d.value)}`)
    .join("<br>");
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  body { font-family: Georgia, serif; line-height: 1.55; margin: 0 5%; color: #111; }
  .kicker { font-family: sans-serif; font-size: 0.72em; letter-spacing: 0.14em; text-transform: uppercase; color: #555; margin-top: 1.2em; margin-bottom: 0.4em; }
  h1 { font-size: 1.7em; line-height: 1.18; margin: 0 0 0.35em 0; }
  .sub { font-family: sans-serif; font-size: 0.9em; color: #444; margin-bottom: 1.1em; padding-bottom: 0.7em; border-bottom: 1px solid #bbb; }
  .card { border: 1px solid #888; background: #f4f4f4; padding: 0.9em 1.1em; margin: 1.1em 0; font-family: sans-serif; font-size: 0.88em; line-height: 1.6; }
  h2 { font-size: 1.1em; margin-top: 1.4em; margin-bottom: 0.4em; font-family: sans-serif; text-transform: uppercase; letter-spacing: 0.08em; }
  .note { font-style: italic; border-left: 3px solid #222; padding-left: 0.9em; margin-top: 1.2em; }
</style>
</head>
<body>
  <div class="kicker">${escapeHtml(sectionTitle)} · ${escapeHtml(c.venue)}${c.isNew ? " · NEW" : ""}</div>
  <h1>${escapeHtml(c.title)}</h1>
  <div class="sub">${escapeHtml(c.when)}${c.subtitle ? ` · ${escapeHtml(c.subtitle)}` : ""}</div>
  <div class="card">${cardHtml}</div>
  ${c.summary ? `<h2>Overview</h2><p>${escapeHtml(c.summary)}</p>` : ""}
  ${c.note ? `<h2>Gazette Note</h2><p class="note">${escapeHtml(c.note)}</p>` : ""}
</body>
</html>`;
}

/** Extracts clean inner body HTML from a full HTML article document for embedding inside a continuous issue. */
export function extractArticleBodyHtml(html: string, duplicateTitle?: string): string {
  let s = String(html || "").trim();
  if (!s) return "";
  const bodyMatch = s.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (bodyMatch) s = bodyMatch[1]!.trim();
  // Strip document-level wrappers/scripts/styles so articles share the issue's cohesive typography.
  s = s
    .replace(/<!doctype[^>]*>/gi, "")
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<\/?(?:html|body)[^>]*>/gi, "")
    .trim();
  // Strip redundant leading kicker/h1/byline if the article's own HTML already starts with the same title.
  if (duplicateTitle) {
    const norm = (t: string) =>
      t
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
    const want = norm(duplicateTitle);
    const h1Match = s.match(/^((?:\s*<div[^>]*class=["'][^"']*kicker[^"']*["'][^>]*>[\s\S]*?<\/div>)?)\s*<h1[^>]*>([\s\S]*?)<\/h1>(\s*<div[^>]*class=["'][^"']*byline[^"']*["'][^>]*>[\s\S]*?<\/div>)?/i);
    if (h1Match && want && norm(h1Match[2]!) === want) {
      s = s.slice(h1Match[0].length).trim();
    }
  }
  // Demote remaining h1/h2 inside embedded articles so the issue's h1 (sections) & h2 (articles) own the Reader TOC.
  s = s
    .replace(/<(\/?)h2(\b[^>]*)>/gi, "<$1h4$2>")
    .replace(/<(\/?)h1(\b[^>]*)>/gi, "<$1h3$2>");
  return s;
}

/**
 * Compiles an entire GazetteEdition into a single typeset, continuous e-ink newspaper HTML document.
 * Opens natively in zk.reader.open() so readers can flip page-by-page through the full issue,
 * jump between sections and articles via the native Contents drawer, and highlight passages.
 */
export function editionToHtml(ed: GazetteEdition): string {
  const safeAnchor = (prefix: string, id: string, idx: number) =>
    `${prefix}-${idx}-${String(id || idx).replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const sections: string[] = [];
  const tocLines: string[] = [];

  // 1. Collect Front Page digest widgets (weather, facts, daily notes) when not duplicated by a full tab.
  const widgets = resolveWidgets(ed);
  const digestBlocks: string[] = [];
  for (const w of widgets) {
    if (w.kind === "weather") {
      const days = (w.days ?? [])
        .map((d) => `<tr><td><strong>${escapeHtml(d.day)}</strong></td><td>${escapeHtml(d.temp)}</td><td>${escapeHtml(d.desc)}</td></tr>`)
        .join("");
      digestBlocks.push(
        `<div class="box"><h3>${escapeHtml(w.title ?? "Weather")}</h3>` +
          (w.current ? `<p class="lead-meta"><strong>${escapeHtml(w.current)}</strong>${w.summary ? ` — ${escapeHtml(w.summary)}` : ""}</p>` : "") +
          (days ? `<table class="tbl">${days}</table>` : "") +
          `</div>`,
      );
    } else if (w.kind === "facts" && w.items.length > 0) {
      const rows = w.items
        .map(
          (i) =>
            `<tr><td><strong>${escapeHtml(i.label)}</strong>${i.note ? `<br><span class="muted">${escapeHtml(i.note)}</span>` : ""}</td><td class="num">${escapeHtml(i.value)}</td></tr>`,
        )
        .join("");
      digestBlocks.push(`<div class="box"><h3>${escapeHtml(w.title ?? "At a Glance")}</h3><table class="tbl">${rows}</table></div>`);
    } else if (w.kind === "note") {
      digestBlocks.push(
        `<div class="box">${w.title ? `<h3>${escapeHtml(w.title)}</h3>` : ""}<p>${escapeHtml(w.body)}</p>${w.footer ? `<p class="muted">${escapeHtml(w.footer)}</p>` : ""}</div>`,
      );
    }
  }

  // 2. Render each tab as a clean newspaper section.
  let secIdx = 0;
  let artIdx = 0;
  for (const tab of ed.tabs) {
    secIdx++;
    const secAnchor = safeAnchor("sec", tab.id, secIdx);

    if (tab.kind === "articles" && tab.items.length > 0) {
      // Order lead article first so the issue reads like a real front page!
      const ordered = [...tab.items].sort((a, b) => (b.lead ? 1 : 0) - (a.lead ? 1 : 0));
      const tocArts: string[] = [];
      const articleParts: string[] = [];

      for (let i = 0; i < ordered.length; i++) {
        const a = ordered[i]!;
        artIdx++;
        const anchor = safeAnchor("art", a.id, artIdx);
        const meta = [a.source, a.author ? `By ${a.author}` : "", a.readTime, a.date].filter(Boolean).join(" · ");
        tocArts.push(
          `<li><a href="#${anchor}">${escapeHtml(a.title)}</a>${a.readTime ? ` <span class="muted">(${escapeHtml(a.readTime)})</span>` : ""}</li>`,
        );

        const docTarget = articleDocTarget(a);
        const bodyHtml = a.html && a.html.trim() ? extractArticleBodyHtml(a.html, a.title) : "";
        const pdfHint =
          docTarget && !bodyHtml
            ? `<p class="why"><em>${docTarget.format.toUpperCase()} document — open directly from the Front Page or section tab to read the full ${docTarget.format.toUpperCase()}.</em></p>`
            : "";
        const fallbackBody =
          !bodyHtml && a.summary ? `<p>${escapeHtml(a.summary)}</p>` : "";
        const summaryDeck = bodyHtml && a.summary ? `<p class="deck">${escapeHtml(a.summary)}</p>` : "";
        const whyBox = a.whyNote ? `<p class="why"><em>Editor's note:</em> ${escapeHtml(a.whyNote)}</p>` : "";

        articleParts.push(
          `<article id="${anchor}" class="${i === 0 ? "story story-first" : "story"}">` +
            `<div class="kicker">${escapeHtml(a.kicker ?? a.source ?? tab.title)}${docTarget ? ` · ${docTarget.format.toUpperCase()}` : ""}${a.isNew ? " · NEW" : ""}</div>` +
            `<h2>${escapeHtml(a.title)}</h2>` +
            (meta ? `<div class="byline">${escapeHtml(meta)}</div>` : "") +
            summaryDeck +
            whyBox +
            (bodyHtml || fallbackBody) +
            pdfHint +
            `</article>`,
        );
      }

      tocLines.push(
        `<div class="toc-sec"><a class="toc-sec-link" href="#${secAnchor}">${escapeHtml(tab.title)}</a><ol>${tocArts.join("")}</ol></div>`,
      );
      sections.push(
        `<section id="${secAnchor}" class="section">` +
          `<div class="sec-rule"></div><h1>${escapeHtml(tab.title)}</h1>` +
          articleParts.join("\n") +
          `</section>`,
      );
    } else if (tab.kind === "briefs" && tab.items.length > 0) {
      tocLines.push(
        `<div class="toc-sec"><a class="toc-sec-link" href="#${secAnchor}">${escapeHtml(tab.title)}</a> <span class="muted">(${tab.items.length})</span></div>`,
      );
      const itemsHtml = tab.items
        .map(
          (b) =>
            `<div class="brief">${b.kicker ? `<div class="kicker">${escapeHtml(b.kicker)}</div>` : ""}<h3>${escapeHtml(b.title)}</h3><ul>${b.bullets.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>${b.note ? `<p class="muted"><em>${escapeHtml(b.note)}</em></p>` : ""}</div>`,
        )
        .join("\n");
      sections.push(
        `<section id="${secAnchor}" class="section"><div class="sec-rule"></div><h1>${escapeHtml(tab.heading ?? tab.title)}</h1>${itemsHtml}</section>`,
      );
    } else if (tab.kind === "listings" && tab.items.length > 0) {
      tocLines.push(
        `<div class="toc-sec"><a class="toc-sec-link" href="#${secAnchor}">${escapeHtml(tab.title)}</a> <span class="muted">(${tab.items.length})</span></div>`,
      );
      const itemsHtml = tab.items
        .map(
          (c) =>
            `<div class="listing"><div class="kicker">${escapeHtml(c.when)} · ${escapeHtml(c.venue)}${c.isNew ? " · NEW" : ""}</div><h3>${escapeHtml(c.title)}</h3>${c.subtitle || c.meta ? `<div class="byline">${escapeHtml([c.subtitle, c.meta].filter(Boolean).join(" · "))}</div>` : ""}${c.summary ? `<p>${escapeHtml(c.summary)}</p>` : ""}${c.note ? `<p class="why">${escapeHtml(c.note)}</p>` : ""}</div>`,
        )
        .join("\n");
      sections.push(
        `<section id="${secAnchor}" class="section"><div class="sec-rule"></div><h1>${escapeHtml(tab.heading ?? tab.title)}</h1>${itemsHtml}</section>`,
      );
    } else if (tab.kind === "agenda" && (tab.today.length > 0 || (tab.upcoming?.length ?? 0) > 0 || (tab.forecast?.length ?? 0) > 0)) {
      tocLines.push(
        `<div class="toc-sec"><a class="toc-sec-link" href="#${secAnchor}">${escapeHtml(tab.title)}</a></div>`,
      );
      const todayRows = tab.today
        .map(
          (ev) =>
            `<tr><td class="time">${escapeHtml(ev.time)}</td><td><strong>${escapeHtml(ev.title)}</strong>${ev.place ? `<br><span class="muted">${escapeHtml(ev.place)}</span>` : ""}${ev.note ? `<br><em>${escapeHtml(ev.note)}</em>` : ""}</td></tr>`,
        )
        .join("");
      const upRows = (tab.upcoming ?? [])
        .map(
          (ev) =>
            `<tr><td class="time">${escapeHtml([ev.day, ev.time].filter(Boolean).join(" "))}</td><td>${escapeHtml(ev.title)}${ev.place ? ` <span class="muted">· ${escapeHtml(ev.place)}</span>` : ""}</td></tr>`,
        )
        .join("");
      const fcRows = (tab.forecast ?? [])
        .map((f) => `<tr><td class="time">${escapeHtml(f.day)}</td><td>${escapeHtml(f.temp)}</td><td class="muted">${escapeHtml(f.desc)}</td></tr>`)
        .join("");
      sections.push(
        `<section id="${secAnchor}" class="section"><div class="sec-rule"></div><h1>${escapeHtml(tab.title)}</h1>` +
          (todayRows ? `<h3>${escapeHtml(tab.todayTitle ?? "Today")}</h3><table class="tbl">${todayRows}</table>` : "") +
          (upRows ? `<h3>${escapeHtml(tab.upcomingTitle ?? "Coming Up")}</h3><table class="tbl">${upRows}</table>` : "") +
          (fcRows ? `<h3>${escapeHtml(tab.forecastTitle ?? "Weather")}</h3><table class="tbl">${fcRows}</table>` : "") +
          `</section>`,
      );
    }
  }

  const mastMeta = [ed.number, ed.city, ed.weather].filter(Boolean).join("  ·  ");
  const subLine = [ed.dateLine, ed.subtitle].filter(Boolean).join("  ·  ");
  const quoteWidget = widgets.find((w): w is Extract<GazetteWidget, { kind: "quote" }> => w.kind === "quote");
  const quote = ed.quote ?? (quoteWidget ? { text: quoteWidget.text, source: quoteWidget.source } : undefined);

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  body { font-family: Georgia, serif; line-height: 1.55; margin: 0 5%; color: #111; }
  p { text-indent: 0; margin: 0.55em 0; }
  .masthead { text-align: center; border-top: 3px solid #111; border-bottom: 3px double #111; padding: 0.8em 0 0.75em 0; margin: 0.2em 0 1em 0; }
  .mast-meta { font-family: sans-serif; font-size: 0.72em; letter-spacing: 0.12em; text-transform: uppercase; color: #555; margin-bottom: 0.45em; }
  .mast-title { font-family: Georgia, serif; font-size: 2.0em; font-weight: bold; letter-spacing: 0.04em; line-height: 1.1; margin: 0.1em 0 0.3em 0; }
  .mast-sub { font-style: italic; font-size: 0.92em; color: #444; }
  .epigraph { border-left: 3px solid #222; margin: 1em 0 1.2em 0; padding: 0.2em 0 0.2em 0.9em; font-style: italic; color: #222; }
  .epigraph .src { font-style: normal; font-family: sans-serif; font-size: 0.78em; color: #555; margin-top: 0.3em; }
  .toc { border: 1px solid #888; padding: 0.8em 1em; margin: 1em 0 1.3em 0; background: #f6f6f6; }
  .toc-head { font-family: sans-serif; font-size: 0.76em; font-weight: bold; letter-spacing: 0.14em; text-transform: uppercase; color: #333; margin-bottom: 0.5em; }
  .toc-sec { margin: 0.45em 0; }
  .toc-sec-link { font-family: sans-serif; font-weight: bold; font-size: 0.9em; text-decoration: none; color: #111; }
  .toc ol { margin: 0.25em 0 0.35em 1.2em; padding: 0; }
  .toc li { margin: 0.2em 0; font-size: 0.92em; }
  .toc a { color: #111; text-decoration: none; }
  .box { border: 1px solid #999; padding: 0.7em 0.9em; margin: 0.9em 0; }
  .section { page-break-before: always; }
  .sec-rule { border-top: 2px solid #111; margin-bottom: 0.35em; }
  h1 { font-family: sans-serif; font-size: 0.92em; letter-spacing: 0.16em; text-transform: uppercase; color: #222; margin: 0 0 1em 0; border-bottom: 1px solid #bbb; padding-bottom: 0.35em; }
  .story { page-break-before: always; }
  .story-first { page-break-before: auto; }
  .kicker { font-family: sans-serif; font-size: 0.72em; letter-spacing: 0.14em; text-transform: uppercase; color: #555; margin-bottom: 0.35em; }
  h2 { font-family: Georgia, serif; font-size: 1.65em; line-height: 1.18; margin: 0 0 0.4em 0; }
  h3 { font-family: Georgia, serif; font-size: 1.18em; line-height: 1.25; margin: 1.1em 0 0.35em 0; }
  h4 { font-family: sans-serif; font-size: 0.95em; text-transform: uppercase; letter-spacing: 0.06em; margin: 1em 0 0.3em 0; }
  .byline { font-family: sans-serif; font-size: 0.82em; color: #555; border-bottom: 1px solid #bbb; padding-bottom: 0.7em; margin-bottom: 1em; }
  .deck { font-style: italic; color: #333; margin: 0 0 0.8em 0; text-indent: 0; }
  .why { font-size: 0.9em; border-left: 3px solid #444; padding-left: 0.8em; color: #333; margin: 0 0 1em 0; text-indent: 0; }
  blockquote { border-left: 3px solid #222; margin: 1em 0; padding: 0.15em 0 0.15em 0.9em; font-style: italic; }
  .brief, .listing { border-bottom: 1px solid #ccc; padding-bottom: 0.8em; margin-bottom: 1em; }
  .tbl { width: 100%; border-collapse: collapse; font-size: 0.9em; margin: 0.4em 0 0.8em 0; }
  .tbl td { padding: 0.3em 0.4em 0.3em 0; border-bottom: 1px solid #ddd; vertical-align: top; }
  .tbl .time { font-family: sans-serif; font-weight: bold; width: 24%; white-space: nowrap; }
  .tbl .num { font-weight: bold; text-align: right; white-space: nowrap; }
  .muted { font-family: sans-serif; font-size: 0.85em; color: #555; }
  .colophon { text-align: center; font-family: sans-serif; font-size: 0.76em; letter-spacing: 0.14em; text-transform: uppercase; color: #666; border-top: 1px solid #bbb; padding-top: 1em; margin-top: 2em; }
</style>
</head>
<body>
  <div class="masthead">
    ${mastMeta ? `<div class="mast-meta">${escapeHtml(mastMeta)}</div>` : ""}
    <div class="mast-title">${escapeHtml(ed.title)}</div>
    <div class="mast-sub">${escapeHtml(subLine)}</div>
  </div>
  ${quote ? `<div class="epigraph">“${escapeHtml(quote.text)}”${quote.source ? `<div class="src">— ${escapeHtml(quote.source)}</div>` : ""}</div>` : ""}
  ${tocLines.length > 0 ? `<div class="toc"><div class="toc-head">In This Issue</div>${tocLines.join("\n")}</div>` : ""}
  ${digestBlocks.join("\n")}
  ${sections.join("\n")}
  <div class="colophon">— End of Issue · ${escapeHtml(ed.title)} · ${escapeHtml(ed.dateLine)} —</div>
</body>
</html>`;
}

/** Formats preview highlights/underlines/comments into a clean Zotero HTML child note. */
export function annotationsToNoteHtml(annotations: zk.reader.PreviewAnnotation[], header = "Highlights from Preview"): string {
  const blocks = annotations.map((a) => {
    const loc = a.pageLabel ? ` <span style="color:#666">(${escapeHtml(a.pageLabel)})</span>` : "";
    const tagStr = a.tags && a.tags.length ? ` <span style="color:#666">[${a.tags.map((t) => `#${escapeHtml(t)}`).join(" ")}]</span>` : "";
    const quote = `<blockquote><p>${escapeHtml(a.text)}${loc}${tagStr}</p></blockquote>`;
    const comment = a.comment ? `<p>${escapeHtml(a.comment)}</p>` : "";
    return `${quote}${comment}`;
  });
  return `<h3>${escapeHtml(header)}</h3>\n${blocks.join("\n")}`;
}
