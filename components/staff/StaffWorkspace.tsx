"use client";

import { Bell, Check, ChefHat, ClipboardList, Clock3, CreditCard, DoorOpen, ExternalLink, Hourglass, LayoutGrid, LoaderCircle, LogOut, type LucideIcon, QrCode, RefreshCw, ShieldCheck, Users, Utensils, Volume2, VolumeX, X } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { ApiError, errorMessage, staffApi } from "@/lib/client/api";
import { formatPrice } from "@/lib/shared/money";
import { elapsed } from "@/lib/shared/time";
import type { Feature } from "@/lib/shared/operations";
import type { PaymentReview, StaffState } from "@/lib/shared/types";
import { wording } from "@/lib/shared/wording";
import { BillCard } from "./BillCard";
import { FloorPlan } from "./FloorPlan";
import { ArrivalsPanel, IssuesPanel, PreordersPanel, WaitlistPanel } from "./OperationsPanels";
import { MenuEditor } from "./MenuEditor";
import { OrderCard } from "./OrderCard";
import { JoinRequestsPanel } from "./PartyList";
import { ReservationDesk } from "./ReservationDesk";
import { TableQrCodes } from "./TableQrCodes";
import { TeamPanel } from "./TeamPanel";
import { EmptyState, type StaffAction, Stat } from "./parts";
import { useStaffAlerts } from "./useStaffAlerts";

type Section = "reservations" | "floor" | "orders" | "kitchen" | "requests" | "payments" | "qr" | "menu" | "team" | "arrival" | "waitlist" | "preorders";
const SECTIONS: { id: Section; label: string; icon: LucideIcon }[] = [
  { id: "reservations", label: "Reservations", icon: Clock3 },
  { id: "floor", label: "Floor overview", icon: LayoutGrid },
  { id: "orders", label: "Incoming orders", icon: Utensils },
  { id: "kitchen", label: "Kitchen", icon: ChefHat },
  { id: "requests", label: "Guest requests", icon: Bell },
  { id: "payments", label: "Payments", icon: CreditCard },
  { id: "qr", label: "Table QR codes", icon: QrCode },
  { id: "menu", label: "Menu & pairings", icon: Utensils },
];
/** Added to the navigation only while the matching feature is on. */
const LATER_SECTIONS: { id: Section & Feature; label: string; icon: LucideIcon }[] = [
  { id: "arrival", label: "Arrivals & tables", icon: DoorOpen },
  { id: "waitlist", label: "Waitlist", icon: Hourglass },
  { id: "preorders", label: "Preorders", icon: ClipboardList },
];
/** Only for the main key. */
const TEAM_SECTION: { id: Section; label: string; icon: LucideIcon } = { id: "team", label: "Team", icon: Users };
const REQUEST_LABELS: Record<string, string> = {
  waiter: "Call waiter",
  water: "Water, please",
  napkins: "Extra napkins",
  bill: "The bill, please",
  cutlery: "Extra cutlery",
  other: "Something else",
};
const ALL_STATIONS = "All stations";
const REVIEW: Record<PaymentReview["kind"], string> = {
  mismatch: "does not match an open bill. Check it in the provider dashboard. Nothing was credited here.",
  refund: "was refunded in the provider dashboard. The bill here still shows as paid.",
  dispute: "is disputed by the guest’s bank. Answer it in the provider dashboard before its deadline. The bill here still shows as paid.",
};

/** The protected staff page: sign-in, then its sections fed by one live read. */
export function StaffWorkspace({ approved }: { approved: boolean }) {
  const words = wording(approved);
  const [data, setData] = useState<StaffState | null>(null);
  const [phase, setPhase] = useState<"loading" | "login" | "ready">("loading");
  const [staffKey, setStaffKey] = useState("");
  const [chosen, setSection] = useState<Section>("floor");
  const [station, setStation] = useState(ALL_STATIONS);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const requestId = useRef(0);
  const loading = useRef(false);
  const refresh = useCallback(async (force = false) => {
    if (loading.current && !force) return;
    const request = ++requestId.current;
    loading.current = true;
    try {
      const result = await staffApi<StaffState>("staff");
      if (request !== requestId.current) return;
      setData(result);
      setPhase("ready");
      setUpdatedAt(new Date());
      setError("");
    } catch (caught) {
      if (request !== requestId.current) return;
      if (caught instanceof ApiError && caught.status === 401) {
        setPhase("login");
        setData(null);
      } else {
        setError(errorMessage(caught));
        setPhase((current) => (current === "loading" ? "login" : current));
      }
    } finally {
      if (request === requestId.current) loading.current = false;
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (phase !== "ready") return;
    const poll = () => {
      if (document.hidden) return;
      setNow(Date.now());
      void refresh();
    };
    const timer = setInterval(poll, 5000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [phase, refresh]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  const act: StaffAction = async (action, body, message, busyKey = action) => {
    setBusy(busyKey);
    setError("");
    try {
      await staffApi(action, body);
      setNotice(message);
      await refresh(true);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy("");
    }
  };
  async function signIn(event: FormEvent) {
    event.preventDefault();
    setBusy("login");
    setError("");
    try {
      await staffApi("staffLogin", { key: staffKey });
      setStaffKey("");
      await refresh(true);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy("");
    }
  }
  async function signOut() {
    setBusy("logout");
    try {
      await staffApi("staffLogout", {});
      requestId.current++;
      loading.current = false;
      setData(null);
      setPhase("login");
      setSection("floor");
      setNotice("Signed out.");
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy("");
    }
  }
  const operations = data?.operations ?? null;
  const alerts = useStaffAlerts(data);
  const kitchenOnly = data?.me.role === "kitchen";
  const section = kitchenOnly ? "kitchen" : chosen;
  const sections = kitchenOnly
    ? SECTIONS.filter((entry) => entry.id === "kitchen")
    : [
        ...SECTIONS,
        ...LATER_SECTIONS.filter((entry) => operations?.features.includes(entry.id)),
        ...(data?.me.role === "owner" ? [TEAM_SECTION] : []),
      ];
  const badges: Partial<Record<Section, number>> = {
    orders: data?.orders.filter((order) => order.status === "submitted").length,
    requests: (data?.requests.length ?? 0) + (operations?.issues.length ?? 0) + (operations?.joins.length ?? 0),
    arrival: operations?.arrivals.filter((booking) => booking.arrivedAt || booking.overdue).length,
    waitlist: operations?.waitlist.filter((party) => party.status === "waiting").length,
    preorders: operations?.preorders.filter((preorder) => preorder.status === "submitted").length,
  };
  const incoming = data?.orders.filter((order) => order.status === "submitted") ?? [];
  const kitchen = data?.orders.filter((order) => order.status === "cooking" || order.status === "ready") ?? [];
  const stations = [ALL_STATIONS, ...new Set(kitchen.flatMap((order) => order.items.map((item) => item.station)))];
  const onPass = kitchen.filter(
    (order) => station === ALL_STATIONS || order.items.some((item) => item.station === station),
  );
  const openRequests = data?.requests ?? [];
  const awaitingPayment =
    data?.sessions.filter((session) => session.status === "open" && (session.paymentRequested || session.guestsLeft)) ?? [];
  const settled = data?.sessions.filter((session) => session.status === "paid") ?? [];
  return (
    <div className="orchid-staff">
      <header className="staff-header">
        <Link prefetch={false} href="/" className="staff-wordmark">
          ORCHID<span>RESTAURANT</span>
        </Link>
        <span className="staff-header-tag">
          <ShieldCheck size={16} />
          {data?.me.name ? ` Staff workspace · ${data.me.name}` : " Staff workspace"}
        </span>
        <Link prefetch={false} className="staff-guest-link" href="/dine">
          {"Guest menu "}
          <ExternalLink size={15} />
        </Link>
      </header>
      {words.staffBanner && <div className="staff-evaluation">{words.staffBanner}</div>}
      {phase === "loading" ? (
        <main id="main" className="staff-auth">
          <LoaderCircle className="staff-spin" />
          <h1>Opening the workspace…</h1>
        </main>
      ) : phase === "login" ? (
        <main id="main" className="staff-auth">
          <div className="staff-auth-icon">
            <ShieldCheck size={28} />
          </div>
          <p className="staff-eyebrow">FOR THE TEAM</p>
          <h1>
            A little behind
            <br />
            the scenes.
          </h1>
          <p>Sign in to manage the floor, kitchen and guest requests.</p>
          <form onSubmit={(event) => void signIn(event)}>
            <label htmlFor="staff-key">Staff access key</label>
            <input
              id="staff-key"
              type="password"
              autoComplete="current-password"
              required
              minLength={16}
              value={staffKey}
              onChange={(event) => setStaffKey(event.target.value)}
              placeholder="Enter your staff access key"
            />
            <button className="staff-primary" disabled={!!busy}>
              {busy ? <LoaderCircle size={17} className="staff-spin" /> : <ShieldCheck size={17} />}
              {" Sign in securely"}
            </button>
          </form>
          <p className="staff-auth-note">{words.staffKey}</p>
          {error && (
            <div role="alert" className="staff-alert">
              {error}
            </div>
          )}
        </main>
      ) : (
        <div className="staff-shell">
          <aside className="staff-sidebar">
            <p className="staff-eyebrow">SERVICE DESK</p>
            <nav aria-label="Staff navigation">
              {sections.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  className={section === id ? "active" : ""}
                  onClick={() => setSection(id)}
                  aria-current={section === id ? "page" : undefined}
                >
                  <Icon size={19} />
                  <span>{label}</span>
                  {!!badges[id] && <b>{badges[id]}</b>}
                </button>
              ))}
            </nav>
            <div className="staff-sidebar-bottom">
              <p>
                Good service starts
                <br />
                with a clear view.
              </p>
              <button onClick={() => void signOut()} disabled={!!busy}>
                <LogOut size={17} />
                {" Sign out"}
              </button>
            </div>
          </aside>
          <main id="main" className="staff-main">
            <div className="staff-title-row">
              <div>
                <p className="staff-eyebrow">ORCHID / OPERATIONS</p>
                <h1>{sections.find((entry) => entry.id === section)?.label}</h1>
              </div>
              <button
                className="staff-refresh"
                onClick={() => void refresh(true)}
                disabled={!!busy}
                aria-label="Refresh workspace"
              >
                <RefreshCw size={17} />
                {" Refresh"}
              </button>
            </div>
            <div className="staff-live-note">
              <Clock3 size={15} />
              {" Refreshes every 5 seconds"}
              {updatedAt && (
                <span>
                  {"Last updated "}
                  {updatedAt.toLocaleTimeString("en-IN", {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  })}
                </span>
              )}
              {alerts.enabled && (
                <button className="staff-text-button staff-sound" aria-pressed={alerts.sound} onClick={alerts.toggleSound}>
                  {alerts.sound ? <Volume2 size={15} /> : <VolumeX size={15} />}
                  {alerts.sound ? " Alert sound on" : " Alert sound off"}
                </button>
              )}
            </div>
            {error && (
              <div className="staff-alert" role="alert">
                {error}
                <button aria-label="Dismiss error" onClick={() => setError("")}>
                  <X size={17} />
                </button>
              </div>
            )}
            {notice && (
              <div className="staff-success" role="status">
                <Check size={17} /> {notice}
              </div>
            )}
            {data && (
              <>
                {!kitchenOnly && (
                  <section className="staff-stats" aria-label="Live service summary">
                    <Stat label="Active tables" value={String(data.stats.activeTables)} />
                    <Stat label="Incoming orders" value={String(data.stats.pendingOrders)} />
                    <Stat label="Guest requests" value={String(data.stats.openRequests)} />
                    <Stat label="Settled revenue" value={formatPrice(data.stats.revenue)} />
                  </section>
                )}
                {operations?.phoneCheck === "off" && (
                  <div className="staff-alert" role="alert">
                    Guests cannot confirm a mobile number, because no text message service is set up. Until then, open the guest
                    menu from the floor overview and seat them yourself.
                  </div>
                )}
                {section === "floor" && <FloorPlan data={data} now={now} busy={busy} onAction={act} />}
                {section === "orders" && (
                  <>
                    <div className="staff-section-heading">
                      <h2>Waiting for your approval</h2>
                      <p>Review each order before sending it to the kitchen.</p>
                    </div>
                    {incoming.length ? (
                      <div className="staff-order-grid">
                        {incoming.map((order) => (
                          <OrderCard key={order.id} order={order} now={now} busy={busy} onAction={act} />
                        ))}
                      </div>
                    ) : (
                      <EmptyState
                        title="All caught up"
                        description="New guest orders appear here. They reach the kitchen only after you approve them."
                      />
                    )}
                  </>
                )}
                {section === "kitchen" && (
                  <>
                    <div className="staff-section-heading">
                      <h2>On the pass</h2>
                      <p>Timers show time since the latest order update.</p>
                    </div>
                    <div className="staff-tabs" role="group" aria-label="Kitchen station">
                      {stations.map((name) => (
                        <button
                          key={name}
                          className={station === name ? "active" : ""}
                          aria-pressed={station === name}
                          onClick={() => setStation(name)}
                        >
                          {name}
                        </button>
                      ))}
                    </div>
                    {onPass.length ? (
                      <div className="staff-order-grid">
                        {onPass.map((order) => (
                          <OrderCard key={order.id} order={order} now={now} busy={busy} onAction={act} kitchenOnly={kitchenOnly} />
                        ))}
                      </div>
                    ) : (
                      <EmptyState
                        title="A clear kitchen"
                        description={`Approved orders appear here, grouped by cooking station. ${kitchenOnly ? "Mark each one ready when it is done." : "Mark ready, then served."}`}
                      />
                    )}
                  </>
                )}
                {section === "requests" && (
                  <>
                    {operations && <JoinRequestsPanel operations={operations} now={now} busy={busy} onAction={act} />}
                    {operations && <IssuesPanel operations={operations} now={now} busy={busy} onAction={act} />}
                    <div className="staff-section-heading">
                      <h2>A little attention, please</h2>
                      <p>Resolve a request after a team member has attended the table.</p>
                    </div>
                    {openRequests.length ? (
                      <div className="staff-request-grid">
                        {openRequests.map((request) => (
                          <article key={request.id} className="staff-request">
                            <div className="staff-request-bell">
                              <Bell size={22} />
                            </div>
                            <div>
                              <p className="staff-eyebrow">
                                {"TABLE "}
                                {request.tableNumber}
                              </p>
                              <h3>
                                {REQUEST_LABELS[request.kind] ?? request.kind}
                              </h3>
                              {request.note && <p>{request.note}</p>}
                              <p>
                                {elapsed(request.createdAt, now)}
                                {" ago"}
                                {request.acknowledgedAt && " · on the way"}
                              </p>
                            </div>
                            {operations?.features.includes("service") && !request.acknowledgedAt && (
                              <button
                                className="staff-secondary"
                                disabled={!!busy}
                                onClick={() => void act("acknowledgeRequest", { requestId: request.id }, `Table ${request.tableNumber} knows you are on the way.`, request.id)}
                              >
                                On my way
                              </button>
                            )}
                            <button
                              className="staff-secondary"
                              disabled={!!busy}
                              onClick={() =>
                                void act(
                                  "resolveRequest",
                                  {
                                    requestId: request.id,
                                  },
                                  `Table ${request.tableNumber} request resolved.`,
                                  request.id,
                                )
                              }
                            >
                              <Check size={16} />
                              {" Resolve"}
                            </button>
                          </article>
                        ))}
                      </div>
                    ) : (
                      <EmptyState
                        title="Everyone is taken care of"
                        description="Waiter calls and requests for water, napkins or bills will appear here."
                      />
                    )}
                  </>
                )}
                {section === "payments" && (
                  <>
                    <div className="staff-section-heading">
                      <h2>Close with a thank you</h2>
                      <p>
                        Cash needs staff confirmation after all orders are served. Online payments require
                        verified gateway capture.
                      </p>
                    </div>
                    {awaitingPayment.length ? (
                      <div className="staff-order-grid">
                        {awaitingPayment.map((session) => (
                          <BillCard key={session.id} session={session} data={data} busy={busy} onAction={act} />
                        ))}
                      </div>
                    ) : (
                      <EmptyState
                        title="No payments awaiting confirmation"
                        description="Guest cash requests and pending online checkouts appear here. Cash is confirmed by staff; online payment is verified by the gateway."
                      />
                    )}
                    {data.paymentReviews.map((review) => (
                      <div key={review.id} className="staff-alert" role="alert">
                        {`Provider payment ${review.providerPaymentId ?? "unknown"}${review.tableNumber ? ` for table ${review.tableNumber}` : ""} ${REVIEW[review.kind]}`}
                        <button
                          className="staff-secondary"
                          disabled={!!busy}
                          onClick={() =>
                            void act("paymentReviewed", { eventId: review.id }, "Payment marked as reviewed.", review.id)
                          }
                        >
                          Mark reviewed
                        </button>
                      </div>
                    ))}
                    <h2 className="staff-history-title">Settled bills</h2>
                    {settled.length ? (
                      <div className="staff-order-grid">
                        {settled.map((session) => (
                          <BillCard key={session.id} session={session} data={data} busy={busy} onAction={act} />
                        ))}
                      </div>
                    ) : (
                      <p className="staff-muted">No settled sessions yet.</p>
                    )}
                  </>
                )}
                {operations && section === "arrival" && <ArrivalsPanel operations={operations} now={now} busy={busy} onAction={act} />}
                {operations && section === "waitlist" && <WaitlistPanel operations={operations} now={now} busy={busy} onAction={act} />}
                {operations && section === "preorders" && <PreordersPanel operations={operations} now={now} busy={busy} onAction={act} />}
                {section === "reservations" && <ReservationDesk />}
                {section === "qr" && <TableQrCodes codes={data.tableCodes} note={words.tableCards} busy={busy} onAction={act} />}
                {section === "menu" && <MenuEditor />}
                {section === "team" && data.me.role === "owner" && <TeamPanel />}
              </>
            )}
          </main>
        </div>
      )}
    </div>
  );
}
