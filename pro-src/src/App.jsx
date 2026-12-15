// Shell: bottom tab nav on mobile, left sidebar on desktop (>=1024px),
// header sync chip, + FAB, chat bubble, approval watcher, leave-guard
// sheet, sticky SaveBar and toast. Hash routing.
import React, { Suspense, useEffect, useMemo, useState } from "react";
import { NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { useStore, useStoreData, useStoreEdit, useStoreToast } from "./state/store.jsx";
import { useTenantConfig } from "./state/tenant.jsx";
import {
  allowedRoutePaths,
  mobileNavItems,
  mobileOverflowNavItems,
  visibleNavItems,
} from "./lib/tenantNav.js";
import { activeTenantConfig, tenantChrome } from "./lib/tenantBranding.js";
import { isInternal } from "./lib/tenantConfig.js";
import SmoothBoard from "./views/SmoothBoard.jsx";
import JobDetail from "./views/JobDetail.jsx";
import CustomerView from "./views/CustomerView.jsx";
import Today from "./views/Today.jsx";
import Reminders from "./views/Reminders.jsx";
// Off-home routes are code-split (perf Batch D, 2026-08-11): Permits alone is
// ~3k lines + the permit libs; none of these are needed to paint the Jobs
// board on a cold open. The Suspense fallback below already existed for
// Dev/Progress.
const Time = React.lazy(() => import("./views/Time.jsx"));
const Projects = React.lazy(() => import("./views/Projects.jsx"));
const Company = React.lazy(() => import("./views/Company.jsx"));
const Settings = React.lazy(() => import("./views/Settings.jsx"));
const Archive = React.lazy(() => import("./views/Archive.jsx"));
const Permits = React.lazy(() => import("./views/Permits.jsx"));
const TransactionHistory = React.lazy(() => import("./views/TransactionHistory.jsx"));
const OfficeReport = React.lazy(() => import("./views/OfficeReport.jsx"));
const Office = React.lazy(() => import("./views/Office.jsx"));

// Internal-only views (Dev, and Build = /progress) are lazy so they are
// code-split out of the main chunk. A non-internal tenant never registers
// these routes, so the chunks are never requested — the dev tooling is absent
// from their app, not just hidden.
//
// The import is additionally deferred behind an internal check. `React.lazy`
// only invokes this factory when the component actually mounts, and the guard
// below means it cannot mount for a non-internal tenant — so even a future
// mistake in the route registry cannot cause the chunk to be fetched.
const lazyInternal = (load) =>
  React.lazy(async () => {
    if (!isInternal(activeTenantConfig())) return { default: NotFound };
    return load();
  });

const Dev = lazyInternal(() => import("./views/Dev.jsx"));
const Progress = lazyInternal(() => import("./views/Progress.jsx"));
import Placeholder from "./views/Placeholder.jsx";
import SaveBar from "./components/SaveBar.jsx";
import SyncChip from "./components/SyncChip.jsx";
import ChatBubble, { ChatUnreadBadge } from "./components/ChatBubble.jsx";
import VoiceFlowBubble from "./components/VoiceFlowBubble.jsx";
import ApprovalWatcher from "./components/ApprovalWatcher.jsx";
import DocConfirmWatcher from "./components/DocConfirmWatcher.jsx";
import SendInvoiceWatcher from "./components/SendInvoiceWatcher.jsx";
import QboSyncIssueWatcher from "./components/QboSyncIssueWatcher.jsx";
import DedupePrompts from "./components/DedupePrompts.jsx";
import InvoiceDedupAutoResolver from "./components/InvoiceDedupAutoResolver.jsx";
import FollowUpPrompts from "./components/FollowUpPrompts.jsx";
import EmailInsightPrompts from "./components/EmailInsightPrompts.jsx";
import PendingPaymentPrompts from "./components/PendingPaymentPrompts.jsx";
import NotificationRail from "./components/NotificationRail.jsx";
import DocChangeApprovalPrompts from "./components/DocChangeApprovalPrompts.jsx";
import { LiveEditProvider } from "./components/LiveEditProvider.jsx";
import LiveEditBar from "./components/LiveEditBar.jsx";
import DevModeOverlay from "./components/DevModeOverlay.jsx";
import InstallAppBanner from "./components/InstallAppBanner.jsx";
import AppBackHandler from "./components/AppBackHandler.jsx";
import PerfHud from "./components/PerfHud.jsx";
import { docConfirmMessage } from "./lib/docConfirm.js";
import NewJobFlow from "./components/NewJobFlow.jsx";
import Sheet, { Opt } from "./components/Sheet.jsx";
import { appointmentContextFromRoute } from "./lib/appointmentContext.js";
import { logOff } from "./lib/lock.js";
import { useAppSettings } from "./lib/appSettings.js";
import { isAssistantEntitledLocally } from "./lib/assistantLicenseClient.js";
import { anySheetOpen, subscribeSheets } from "./lib/sheetRegistry.js";
import { holdPromptScansForMs } from "./lib/promptScanner.js";


/**
 * The catch-all page. Also what an internal-only view degrades to if it is
 * ever mounted without the internal flag — a tenant sees a plain 404, with no
 * hint that another surface exists.
 */
function NotFound() {
  return <Placeholder icon="🤔" title="Not found" note="That page doesn’t exist." />;
}

/**
 * Element for each gateable route path. Paths absent from the tenant's
 * allow-list are never turned into a <Route>, so they 404 by URL.
 */
const ROUTE_ELEMENTS = {
  "/": <SmoothBoard />,
  "/job/:id": <JobDetail />,
  "/customer/:key": <CustomerView />,
  "/today": <Today />,
  "/reminders": <Reminders />,
  "/history": <TransactionHistory />,
  "/office": <Office />,
  "/office-report": <OfficeReport />,
  "/time": <Time />,
  "/projects": <Projects />,
  "/projects/:projectId": <Projects />,
  "/company": <Company />,
  "/settings": <Settings />,
  "/permits": <Permits />,
  "/progress": <Progress />,
  "/dev": <Dev />,
  "/archive": <Archive />,
};

function Tab({ t, sidebar }) {
  const { devBadge, reminderBadge } = useStoreData();
  const { guardNav, dirtyJobs } = useStoreEdit();
  const nav = useNavigate();
  const loc = useLocation();
  const badge = t.to === "/dev" ? devBadge : t.to === "/reminders" ? reminderBadge : 0;
  return (
    <NavLink
      to={t.to}
      end={t.end}
      onClick={(e) => {
        // Leave guard: unsaved edits + leaving a job detail page.
        if (dirtyJobs > 0 && loc.pathname.startsWith("/job/")) {
          e.preventDefault();
          guardNav(() => nav(t.to));
        }
      }}
      className={({ isActive }) =>
        sidebar
          ? `relative flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold transition-colors ${
              isActive ? "bg-brand text-white" : "text-slate-600 hover:bg-slate-100"
            }`
          : `relative flex flex-col items-center gap-0.5 py-1.5 flex-1 text-[10px] font-medium ${
              isActive ? "text-brand" : "text-slate-500"
            }`
      }
    >
      <span className={sidebar ? "text-base" : "text-lg leading-none"}>{t.ic}</span>
      <span>{t.label}</span>
      {badge > 0 && (
        <span
          className={`absolute bg-red-600 text-white text-[9px] font-extrabold rounded-full min-w-[15px] h-[15px] leading-[15px] text-center px-0.5 ${
            sidebar ? "right-3 top-1/2 -translate-y-1/2" : "top-1 right-[22%]"
          }`}
        >
          {badge}
        </span>
      )}
    </NavLink>
  );
}

function LeaveSheet() {
  // Levi 2026-08-05: only three choices — no "2 items / 145 changes" framing.
  // Backend-only writes use patchAndSave and never stage, so they never open this.
  const { leaveReq, setLeaveReq, saveAll, discardAll } = useStoreEdit();
  if (!leaveReq) return null;
  const close = () => setLeaveReq(null);
  const go = leaveReq.cb;
  return (
    <Sheet title="Unsaved changes" onClose={close}>
      <p className="text-sm text-slate-500 mb-3">
        You have unsaved edits. Choose one:
      </p>
      <Opt
        icon="💾"
        title="Save"
        note="Save your changes, then leave"
        onClick={async () => {
          close();
          await saveAll();
          go && go();
        }}
      />
      <Opt
        icon="🗑️"
        title="Discard"
        note="Throw away the edits, then leave"
        onClick={() => {
          close();
          discardAll();
          go && go();
        }}
      />
      <Opt
        icon="✏️"
        title="Continue editing"
        note="Stay here — keep editing"
        onClick={close}
      />
    </Sheet>
  );
}

function useIsDesktop() {
  const [desktop, setDesktop] = useState(() =>
    typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(min-width: 1024px)").matches : false
  );
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia("(min-width: 1024px)");
    const onMq = () => setDesktop(mq.matches);
    mq.addEventListener("change", onMq);
    return () => mq.removeEventListener("change", onMq);
  }, []);
  return desktop;
}

/** FAB that lifts above the save bar — isolated so App shell doesn't re-render on type. */
function DesktopFab({ onClick, testId, className, children, ariaLabel }) {
  const { dirtyCount } = useStoreEdit();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      data-testid={testId}
      className={`${className} ${dirtyCount ? "bottom-24" : "bottom-6"}`}
    >
      {children}
    </button>
  );
}

function DevOverflowBadge({ overflowTabs }) {
  const { devBadge } = useStoreData();
  if (!(devBadge > 0 && overflowTabs.some((t) => t.to === "/dev"))) return null;
  return (
    <span className="absolute top-1 right-[22%] bg-red-600 text-white text-[9px] font-extrabold rounded-full min-w-[15px] h-[15px] leading-[15px] text-center px-0.5">
      {devBadge}
    </span>
  );
}

function MoreNavOpt({ t, onClose, pathname, navigate }) {
  const { dirtyJobs, guardNav } = useStoreEdit();
  return (
    <Opt
      icon={t.ic}
      title={t.label}
      onClick={() => {
        onClose();
        if (dirtyJobs > 0 && pathname.startsWith("/job/")) guardNav(() => navigate(t.to));
        else navigate(t.to);
      }}
    />
  );
}

/** Toast host — isolated so flash messages don't re-render Routes / Jobs. */
function ToastHost() {
  const { toast } = useStoreToast();
  if (!toast) return null;
  return (
    <div
      className="fixed bottom-20 lg:bottom-8 left-1/2 -translate-x-1/2 z-[70] bg-slate-900 text-white text-sm font-medium px-4 py-2.5 rounded-full shadow-lg max-w-[86vw] text-center"
      data-testid="toast"
    >
      {toast}
    </div>
  );
}

export default function App() {
  // Data-only shell: typing staged edits must NOT re-render the whole app tree.
  const {
    docConfirm,
    error,
    setNewJob,
    refresh,
    jobs,
    loading,
    toggleChat,
    chatUnread,
  } = useStoreData();
  const navigate = useNavigate();
  const { logoSrc } = useAppSettings();
  const config = useTenantConfig();
  const isDesktop = useIsDesktop();
  const loc = useLocation();

  const chrome = useMemo(() => tenantChrome(config), [config]);
  const internal = config.internal === true;
  // Paid AI assistant: LE (seller) always unlocked; other tenants need a license token.
  const assistantOk = isAssistantEntitledLocally({ internal });
  // Live build stamp under Log off (Levi 2026-08-05: "V341" next to full parity build).
  const [appVersionLabel, setAppVersionLabel] = useState("");
  // Stagger sheet mounts (Levi 2026-09-04 freeze): payment "Where does it go?"
  // must stay swipeable. Mount payments alone first; hold dedupe/follow-up/
  // email-insight scanners until the payment card is gone so they don't steal
  // Ignore/swipe (Levi 2026-09-04 Zelle stuck 3–4 min).
  const [bootPayments, setBootPayments] = useState(false);
  const [bootHeavy, setBootHeavy] = useState(false);
  useEffect(() => {
    if (loading) {
      setBootPayments(false);
      setBootHeavy(false);
      return undefined;
    }
    let cancelled = false;
    let unsub = null;
    // Payment + follow-up/email cards park in the left notification rail now
    // (Levi 2026-09-08) — they no longer steal Ignore/swipe, so heavy mounts
    // can arm quickly instead of waiting 25s.
    const tPay = setTimeout(() => {
      if (!cancelled) setBootPayments(true);
    }, 400);
    const armHeavy = () => {
      if (cancelled) return;
      if (anySheetOpen()) {
        if (unsub) return;
        unsub = subscribeSheets((n) => {
          if (n > 0) return;
          if (unsub) {
            unsub();
            unsub = null;
          }
          if (!cancelled) setBootHeavy(true);
        });
        return;
      }
      setBootHeavy(true);
    };
    const tHeavy = setTimeout(armHeavy, 800);
    return () => {
      cancelled = true;
      clearTimeout(tPay);
      clearTimeout(tHeavy);
      if (unsub) unsub();
    };
  }, [loading]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const base = import.meta.env.BASE_URL || "/";
        let label = "";
        try {
          const swRes = await fetch(`${base}sw.js?cb=${Date.now()}`, { cache: "no-store" });
          if (swRes.ok) {
            const txt = await swRes.text();
            const m = txt.match(/const\s+CACHE\s*=\s*["']le-pro-v(\d+)["']/);
            if (m) label = `V${m[1]}`;
          }
        } catch {
          /* offline */
        }
        if (!label) {
          const res = await fetch(`${base}version.json?cb=${Date.now()}`, { cache: "no-store" });
          if (res.ok) {
            const data = await res.json();
            const sha = String(data.gitShaShort || data.gitSha || "").trim().slice(0, 7);
            if (sha) label = sha;
          }
        }
        if (!cancelled && label) setAppVersionLabel(label);
      } catch {
        /* keep empty */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Nav links and registered routes are derived from the SAME allow-list, so
  // a disabled module cannot be hidden-but-reachable. See lib/tenantNav.js.
  const navItems = useMemo(() => visibleNavItems(config), [config]);
  const routePaths = useMemo(() => allowedRoutePaths(config), [config]);

  // Mobile bottom bar: a few primary tabs either side of the ＋/💬 cluster,
  // everything else behind "More". Fitting all ten destinations across a 375px
  // phone left ~35px per tab and the labels ran together.
  const mobileTabs = useMemo(() => mobileNavItems(config), [config]);
  const overflowTabs = useMemo(() => mobileOverflowNavItems(config), [config]);
  const [moreOpen, setMoreOpen] = useState(false);
  const inDetail = loc.pathname.startsWith("/job/");
  const inCustomer = loc.pathname.startsWith("/customer/");

  const showFab = !loc.pathname.startsWith("/archive");
  // The Jobs list renders its own add control docked beside the search bar (see
  // Jobs.jsx). Everywhere else the add control lives in a top action bar here,
  // so it is always visible at the top of the screen and never squeezed into a
  // bottom-nav corner. Exactly one `fab-add` exists per route.
  const isJobsRoute = loc.pathname === "/";
  const isTodayRoute = loc.pathname === "/today";
  // Keep the Jobs list mounted after first visit. With ~4k jobs, remounting
  // regroups + paints the whole board (~1.5s). Hiding it instead makes tab
  // switches feel instant while search/filter state survives.
  const [jobsKeepAlive, setJobsKeepAlive] = useState(true);
  useEffect(() => {
    if (isJobsRoute) setJobsKeepAlive(true);
  }, [isJobsRoute]);
  // Calendar (Today) same pattern — remount walked ~4k jobs for follow-up
  // buckets + unpaid totals (~3s toggle). Keep after first visit (v494).
  // Seed true when the cold hash is already /today so Route + keep-alive
  // never double-mount on the first paint.
  const [todayKeepAlive, setTodayKeepAlive] = useState(isTodayRoute);
  useEffect(() => {
    if (isTodayRoute) setTodayKeepAlive(true);
  }, [isTodayRoute]);
  const showTodayKeepAlive = todayKeepAlive || isTodayRoute;
  // Base jobs are enough for FAB context; staged notes don't change appointment context.
  const fabContext = appointmentContextFromRoute(loc.pathname, {
    effectiveJob: (id) => jobs.find((j) => String(j.id) === String(id)) || null,
    jobs,
  });
  const openNewJob = () => {
    holdPromptScansForMs(25_000);
    setNewJob({ step: "choose", context: fabContext });
  };

  return (
    <LiveEditProvider>
    <AppBackHandler />
    {/* Tech monitor above LE logo — tap/input → paint ms (Levi 2026-09-09). */}
    <PerfHud />
    <div className="min-h-screen lg:flex">
      {/* Desktop sidebar — fixed so it never scrolls away */}
      <aside
        className="hidden lg:fixed lg:bottom-0 lg:left-0 lg:z-40 lg:flex lg:w-64 lg:flex-col border-r border-slate-200 bg-white p-4 gap-1 overflow-y-auto lg-scroll-hidden"
        data-testid="sidebar"
        style={{ top: "var(--perf-hud-h, 28px)" }}
      >
        <div className="flex flex-col items-center px-2 py-4 mb-2">
          <img
            src={chrome.logoUrl || logoSrc}
            alt={chrome.logoAlt}
            width={280}
            height={128}
            className="h-32 w-auto max-w-[280px] object-contain shrink-0"
            style={{ maxHeight: 128, maxWidth: 280, width: "auto", height: "auto" }}
            data-testid="app-logo"
          />
          <div className="mt-2 text-center">
            <div className="font-extrabold tracking-tight text-slate-900 leading-none text-lg">
              {chrome.product}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">{chrome.subtitle}</div>
          </div>
        </div>
        <div className="px-2 mb-3">
          <SyncChip />
        </div>
        <NotificationRail />
        {navItems.map((t) => (
          <Tab key={t.to} t={t} sidebar />
        ))}
        <div className="mt-auto px-2 pt-3 border-t border-slate-100">
          <button
            type="button"
            onClick={() => logOff()}
            className="w-full text-left text-sm font-semibold text-slate-500 hover:text-slate-800 py-2"
            data-testid="log-off-btn"
          >
            Log off
          </button>
          {internal ? (
            <div className="text-[11px] text-slate-400" data-testid="sidebar-app-version">
              {chrome.product}
              {appVersionLabel ? ` · ${appVersionLabel}` : ""} · full parity build
            </div>
          ) : null}
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col lg:pl-64">
        {/*
          Mobile no longer pins the QuickBooks sync chip over the top-right
          (it covered the ＋ Add control). Sync lives in the desktop sidebar
          and in the More menu on the phone.
        */}

        {/* Never let a downgraded preview be mistaken for the real session. */}
        {config.previewingAs ? (
          <div
            className="mx-4 mt-3 rounded-xl bg-amber-100 border border-amber-300 text-amber-900 text-xs font-bold px-3 py-2 text-center"
            data-testid="view-as-banner"
          >
            Previewing as a <b>{config.previewingAs}</b>-tier tenant (not internal) — remove
            <code className="mx-1">?viewAs=</code>from the URL to exit
          </div>
        ) : null}

        {error && (
          <div className="mx-4 mt-3 card border-red-200 bg-red-50 text-red-700 text-sm px-4 py-2.5 flex items-center gap-3">
            <span className="flex-1 min-w-0">Couldn’t reach the server — {error}</span>
            <button className="btn bg-red-100 text-red-700 !py-1.5 shrink-0" onClick={() => refresh()}>
              ↻ Retry
            </button>
          </div>
        )}

        <main
          className={`flex-1 w-full mx-auto px-4 pt-4 pb-24 lg:pb-20 ${
            inDetail || inCustomer ? "max-w-3xl lg:max-w-6xl" : "max-w-3xl"
          }`}
        >
          {/*
            Top action bar for every route EXCEPT the Jobs list (which docks its
            own add control beside the search bar). Always visible on phone and
            desktop browser — same handler/context as the old floating ＋.
          */}
          {showFab && !isJobsRoute ? (
            <div className="flex justify-end mb-3" data-testid="top-add-bar">
              <button
                type="button"
                onClick={openNewJob}
                aria-label="Add"
                data-testid="fab-add"
                className="flex items-center gap-1.5 rounded-xl bg-slate-900 text-white text-sm font-bold px-3.5 py-2 shadow-sm hover:bg-slate-800 active:opacity-80"
              >
                <span className="text-lg leading-none">＋</span>
                <span>Add</span>
              </button>
            </div>
          ) : null}
          {/*
            Only the tenant's allowed paths are registered. A disabled module's
            URL matches nothing and falls through to the catch-all below —
            typing /dev on a non-internal tenant lands on Not found, the same
            as any nonexistent page. Nav-link hiding alone would not do this.

            Jobs stays mounted (hidden) so returning to the home list does not
            pay the multi-second regroup cost again. Calendar does the same
            after its first visit (follow-up buckets over ~4k jobs).
          */}
          {jobsKeepAlive && routePaths.includes("/") ? (
            <div
              hidden={!isJobsRoute}
              style={isJobsRoute ? undefined : { display: "none" }}
              data-testid="jobs-keepalive"
              aria-hidden={!isJobsRoute}
            >
              <SmoothBoard listActive={isJobsRoute} />
            </div>
          ) : null}
          {showTodayKeepAlive && routePaths.includes("/today") ? (
            <div
              hidden={!isTodayRoute}
              style={isTodayRoute ? undefined : { display: "none" }}
              data-testid="today-keepalive"
              aria-hidden={!isTodayRoute}
            >
              <Today calActive={isTodayRoute} />
            </div>
          ) : null}
          <Suspense fallback={<div className="p-4 text-sm font-semibold text-slate-400">Loading…</div>}>
            <Routes>
              {routePaths
                .filter((path) => {
                  if (path === "/") return false;
                  if (path === "/today" && showTodayKeepAlive) return false;
                  return true;
                })
                .map((path) => (
                  <Route key={path} path={path} element={ROUTE_ELEMENTS[path]} />
                ))}
              {/* Home is keep-alive above; only 404 when Jobs is not registered. */}
              {routePaths.includes("/") ? null : <Route path="/" element={<NotFound />} />}
              <Route
                path="*"
                element={isJobsRoute || (showTodayKeepAlive && isTodayRoute) ? null : <NotFound />}
              />
            </Routes>
          </Suspense>
        </main>

        <SaveBar />

        {/*
          Desktop chat only — floating ＋ removed (Levi). Add lives in the top
          bar / Jobs search row so there is exactly one Add control, never a
          second bubble over the page.
        */}
        {isDesktop && assistantOk ? (
          <DesktopFab
            onClick={toggleChat}
            ariaLabel="Chat with Dispatch"
            testId="chat-fab"
            className="fixed z-40 right-6 w-12 h-12 rounded-full bg-brand text-white text-xl shadow-xl flex items-center justify-center"
          >
            💬
            <ChatUnreadBadge unread={chatUnread} />
          </DesktopFab>
        ) : null}

        {assistantOk ? <ChatBubble /> : null}
        <VoiceFlowBubble />
        <NewJobFlow />
        <ApprovalWatcher />
        <DocConfirmWatcher />
        <SendInvoiceWatcher />
        <QboSyncIssueWatcher />
        {/* Payment notices first (Levi 2026-09-04): swipe/Ignore must work even
            while matches fill in. Heavy scanners wait longer. */}
        {bootPayments ? <PendingPaymentPrompts /> : null}
        {bootHeavy ? (
          <>
            <InvoiceDedupAutoResolver />
            <DedupePrompts />
            <FollowUpPrompts />
            <EmailInsightPrompts />
            <DocChangeApprovalPrompts />
          </>
        ) : null}
        <InstallAppBanner />
        {/* LiveEdit / dev-mode authoring tools — internal tenants only. */}
        {internal ? <DevModeOverlay /> : null}
        {internal ? <LiveEditBar /> : null}
        <LeaveSheet />

        {/* Mobile bottom tab nav — primary tabs | ＋ 💬 | More */}
        <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-slate-200 pb-safe" data-testid="bottom-nav">
          <div className="flex max-w-3xl mx-auto items-stretch">
            {mobileTabs.map((t) => (
              <Tab key={t.to} t={t} />
            ))}
            {/* Add moved to the top bar (beside search) — no longer squeezed
                into this bottom-nav corner. Chat stays here. */}
            <div
              className="flex items-center justify-center gap-1 px-1 shrink-0 border-x border-slate-100"
              data-testid="nav-actions"
            >
              {!isDesktop && assistantOk ? (
                <button
                  type="button"
                  onClick={toggleChat}
                  aria-label="Chat with Dispatch"
                  data-testid="chat-fab"
                  className="relative flex flex-col items-center justify-center min-w-[2.5rem] py-1 active:opacity-70"
                >
                  <span className="flex items-center justify-center w-8 h-8 rounded-full bg-brand text-white text-base leading-none shadow-sm">
                    💬
                  </span>
                  <ChatUnreadBadge unread={chatUnread} />
                </button>
              ) : null}
            </div>
            {overflowTabs.length ? (
              <button
                type="button"
                onClick={() => setMoreOpen(true)}
                aria-label="More"
                data-testid="nav-more"
                className="relative flex flex-col items-center gap-0.5 py-1.5 flex-1 text-[10px] font-medium text-slate-500 active:opacity-70"
              >
                <span className="text-lg leading-none">☰</span>
                <span>More</span>
                {/* Badges from hidden tabs must still be visible, or a pending
                    item behind "More" would go unnoticed. */}
                <DevOverflowBadge overflowTabs={overflowTabs} />
              </button>
            ) : null}
          </div>
        </nav>

        {/* Mobile: notifications stay on a left strip so they never cover the page. */}
        <div
          className="lg:hidden fixed left-2 top-16 z-[45] w-[min(92vw,20rem)] max-h-[70vh] overflow-y-auto"
          data-testid="notification-rail-mobile"
        >
          <NotificationRail compact />
        </div>

        {moreOpen ? (
          <Sheet title="More" onClose={() => setMoreOpen(false)}>
            <div data-testid="nav-more-sheet">
              {/* QuickBooks last-sync lives here on mobile — not over the front page. */}
              <div className="mb-3 px-0.5" data-testid="more-sync-row">
                <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wide mb-1.5">
                  QuickBooks
                </p>
                <SyncChip />
              </div>
              <div className="mb-3">
                <NotificationRail compact />
              </div>
              {overflowTabs.map((t) => (
                <MoreNavOpt
                  key={t.to}
                  t={t}
                  onClose={() => setMoreOpen(false)}
                  pathname={loc.pathname}
                  navigate={navigate}
                />
              ))}
            </div>
          </Sheet>
        ) : null}

        {docConfirm && (
          <div
            className="fixed top-4 left-1/2 -translate-x-1/2 z-[70] bg-emerald-600 text-white text-sm font-semibold px-5 py-3 rounded-2xl shadow-xl max-w-[92vw] text-center"
            data-testid="doc-confirm-banner"
          >
            ✓ {docConfirmMessage(docConfirm)}
          </div>
        )}
        <ToastHost />
      </div>
    </div>
    </LiveEditProvider>
  );
}
