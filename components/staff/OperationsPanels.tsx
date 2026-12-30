"use client";

import { Check, X } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { formatTime, type StaffBooking, todayInKolkata } from "@/lib/shared/booking";
import { formatPrice } from "@/lib/shared/money";
import { holdMinutesLeft, type Operations } from "@/lib/shared/operations";
import { elapsed } from "@/lib/shared/time";
import { EmptyState, type StaffAction } from "./parts";

interface PanelProps {
  operations: Operations;
  now: number;
  busy: string;
  onAction: StaffAction;
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

function Heading({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="staff-section-heading">
      <h2>{title}</h2>
      <p>{children}</p>
    </div>
  );
}

function BookingSummary({ booking }: { booking: StaffBooking }) {
  return (
    <>
      <p className="staff-eyebrow">
        {`${booking.day} · ${formatTime(booking.start)} IST · TABLE ${booking.place}`}
      </p>
      <h3>{`${booking.name} · ${booking.guests} guests`}</h3>
      <p>{[booking.id, booking.phone, booking.status].join(" · ")}</p>
    </>
  );
}

/** Today's bookings, table changes, overdue parties and closures of single tables. */
export function ArrivalsPanel({ operations, now, busy, onAction }: PanelProps) {
  const { arrivals, closures, tables, graceMinutes } = operations;
  function closeTable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void onAction(
      "tableClose",
      {
        table: form.get("table"),
        day: form.get("day"),
        start: minutesOf(String(form.get("start"))),
        end: minutesOf(String(form.get("end"))),
        reason: form.get("reason"),
      },
      `Table ${String(form.get("table"))} closed for that time.`,
    );
  }
  return (
    <>
      <Heading title="Arriving today">
        {`A no-show can be recorded ${graceMinutes} minutes after the booking time, and only by staff.`}
      </Heading>
      {arrivals.length ? (
        <div className="staff-request-grid">
          {arrivals.map((booking) => (
            <article key={booking.id} className="staff-request staff-operations-card">
              <div>
                <BookingSummary booking={booking} />
                {booking.arrivedAt && <p className="staff-operations-good">{`Checked in ${elapsed(booking.arrivedAt, now)} ago`}</p>}
                {booking.overdue && <p className="staff-operations-late">Overdue. Call the guest before recording a no-show.</p>}
                {(booking.occasion || booking.seating) && (
                  <p>{[booking.occasion, booking.seating && `Seating request: ${booking.seating}`].filter(Boolean).join(" · ")}</p>
                )}
                {booking.notes && <p>{booking.notes}</p>}
              </div>
              <div className="staff-operations-actions">
                <label>
                  Table
                  <select
                    value={booking.place}
                    disabled={!!busy}
                    onChange={(event) =>
                      void onAction(
                        "bookingTable",
                        { id: booking.id, revision: booking.revision, table: event.target.value },
                        `${booking.name} moved to table ${event.target.value}.`,
                        booking.id,
                      )
                    }
                  >
                    {!tables.some((table) => table.id === booking.place) && <option>{booking.place}</option>}
                    {tables.map((table) => (
                      <option key={table.id} value={table.id} disabled={table.seats < booking.guests}>
                        {`${table.id} (${table.seats} seats)`}
                      </option>
                    ))}
                  </select>
                </label>
                {(booking.status === "pending" ? (["confirmed"] as const) : (["seated"] as const)).map((status) => (
                  <button
                    key={status}
                    className="staff-secondary"
                    disabled={!!busy}
                    onClick={() =>
                      void onAction("reservationAdminStatus", { id: booking.id, revision: booking.revision, status }, `${booking.name} ${status}.`, booking.id)
                    }
                  >
                    <Check size={16} />
                    {status === "confirmed" ? " Confirm" : " Seat"}
                  </button>
                ))}
                {booking.overdue && (
                  <button
                    className="staff-secondary"
                    disabled={!!busy}
                    onClick={() => {
                      if (!window.confirm(`Record ${booking.name} as a no-show and free table ${booking.place}?`)) return;
                      void onAction(
                        "reservationAdminStatus",
                        { id: booking.id, revision: booking.revision, status: "no-show" },
                        `${booking.name} recorded as a no-show.`,
                        booking.id,
                      );
                    }}
                  >
                    No-show
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState title="No one left to seat" description="Today’s pending and confirmed bookings appear here. Guests who check in move to the top." />
      )}
      <Heading title="Close one table">A closed table is not offered to bookings or the waitlist in that time.</Heading>
      <section className="reservation-admin">
        <form onSubmit={closeTable}>
          <div className="booking-grid">
            <label>
              Table
              <select name="table" required>
                {tables.map((table) => (
                  <option key={table.id}>{table.id}</option>
                ))}
              </select>
            </label>
            <label>
              Date
              <input type="date" name="day" required min={todayInKolkata(now)} defaultValue={todayInKolkata(now)} />
            </label>
            <label>
              From (IST)
              <input type="time" name="start" required step={300} />
            </label>
            <label>
              Until (IST)
              <input type="time" name="end" required step={300} />
            </label>
            <label>
              Reason (staff only)
              <input name="reason" maxLength={100} />
            </label>
          </div>
          <button className="staff-secondary" disabled={!!busy}>
            Close table
          </button>
        </form>
        {closures.map((closure) => (
          <article key={closure.id}>
            <p>{`Table ${closure.table} · ${closure.day} · ${formatTime(closure.start)} to ${formatTime(closure.end)} IST${closure.reason && ` · ${closure.reason}`}`}</p>
            <button
              className="staff-text-button"
              disabled={!!busy}
              onClick={() => void onAction("tableReopen", { id: closure.id }, `Table ${closure.table} is open again.`)}
            >
              Reopen table
            </button>
          </article>
        ))}
      </section>
    </>
  );
}

const WAIT_LABELS = { waiting: "Waiting", offered: "Table held", seated: "Seated", expired: "Offer expired", completed: "Completed", left: "Left" };

export function WaitlistPanel({ operations, now, busy, onAction }: PanelProps) {
  const { waitlist, tables, formsOpen } = operations;
  const [choices, setChoices] = useState<Record<string, string>>({});
  return (
    <>
      <Heading title="Waiting for a table">An offer holds the table for 15 minutes, then releases it. Messages are not sent automatically.</Heading>
      {!formsOpen && (
        <div className="staff-alert" role="alert">
          Guests cannot join from the website, because the bot check (Cloudflare Turnstile) is not set up.
        </div>
      )}
      {waitlist.length ? (
        <div className="staff-request-grid">
          {waitlist.map((party) => {
            const update = (status: string, notice: string) =>
              void onAction("waitlistUpdate", { id: party.id, revision: party.revision, status }, notice, party.id);
            const canOffer = party.status === "waiting" || party.status === "expired";
            return (
              <article key={party.id} className="staff-request staff-operations-card">
                <div>
                  <p className="staff-eyebrow">{`${WAIT_LABELS[party.status]}${party.table ? ` · TABLE ${party.table}` : ""}`}</p>
                  <h3>{`${party.name} · ${party.guests} guests`}</h3>
                  <p>{[party.phone, party.seating, `joined ${elapsed(party.joinedAt, now)} ago`].filter(Boolean).join(" · ")}</p>
                  {party.offerExpiresAt && (
                    <p className="staff-operations-late">{`Held for ${holdMinutesLeft(party.offerExpiresAt, now)} more min`}</p>
                  )}
                </div>
                <div className="staff-operations-actions">
                  {canOffer && (
                    <>
                      <label>
                        Table
                        <select value={choices[party.id] ?? ""} onChange={(event) => setChoices((current) => ({ ...current, [party.id]: event.target.value }))}>
                          <option value="">Best fit</option>
                          {tables
                            .filter((table) => table.seats >= party.guests)
                            .map((table) => (
                              <option key={table.id} value={table.id}>
                                {`${table.id} (${table.seats} seats)`}
                              </option>
                            ))}
                        </select>
                      </label>
                      <button
                        className="staff-secondary"
                        disabled={!!busy}
                        onClick={() =>
                          void onAction("waitlistOffer", { id: party.id, revision: party.revision, table: choices[party.id] ?? "" }, `Table held for ${party.name}.`, party.id)
                        }
                      >
                        Offer table
                      </button>
                    </>
                  )}
                  {party.status === "offered" && (
                    <button className="staff-secondary" disabled={!!busy} onClick={() => update("seated", `${party.name} seated.`)}>
                      <Check size={16} /> Seat
                    </button>
                  )}
                  {party.status === "seated" ? (
                    <button className="staff-secondary" disabled={!!busy} onClick={() => update("completed", `${party.name}’s table is free again.`)}>
                      Visit finished
                    </button>
                  ) : (
                    <button className="staff-text-button" disabled={!!busy} onClick={() => update("left", `${party.name} removed from the waitlist.`)}>
                      <X size={15} /> Remove
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState title="No one is waiting" description="Walk-in parties who join from the website appear here in order." />
      )}
    </>
  );
}

export function PreordersPanel({ operations, busy, onAction }: PanelProps) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  return (
    <>
      <Heading title="Dishes chosen before arrival">Accepting creates no charge and no kitchen ticket. Hand the list to the kitchen yourself.</Heading>
      {operations.preorders.length ? (
        <div className="staff-order-grid">
          {operations.preorders.map(({ booking, lines, revision, status }) => {
            const note = notes[booking.id] ?? "";
            const review = (next: string, notice: string) =>
              void onAction("preorderReview", { id: booking.id, revision, status: next, note }, notice, booking.id);
            return (
              <article key={booking.id} className="staff-session-card staff-operations-card">
                <BookingSummary booking={booking} />
                <ul className="staff-preorder-lines">
                  {lines.map((line, index) => (
                    <li key={index}>
                      <strong>{`${line.quantity} × ${line.name}`}</strong>
                      <span>{[line.portion, line.spice !== "none" && line.spice, line.note].filter(Boolean).join(" · ")}</span>
                    </li>
                  ))}
                </ul>
                <p>{`Reference value ${formatPrice(lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0))}. Not charged.`}</p>
                {status === "submitted" ? (
                  <>
                    <label className="staff-preorder-note">
                      Note to the guest (needed to decline)
                      <input maxLength={200} value={note} onChange={(event) => setNotes((current) => ({ ...current, [booking.id]: event.target.value }))} />
                    </label>
                    <div className="staff-operations-actions">
                      <button className="staff-primary" disabled={!!busy} onClick={() => review("approved", `Preorder for ${booking.name} accepted.`)}>
                        Accept
                      </button>
                      <button className="staff-secondary" disabled={!!busy || !note.trim()} onClick={() => review("rejected", `Preorder for ${booking.name} declined.`)}>
                        Decline
                      </button>
                    </div>
                  </>
                ) : (
                  <button className="staff-secondary" disabled={!!busy} onClick={() => review("handed-off", `Preorder for ${booking.name} handed to the kitchen.`)}>
                    <Check size={16} /> Handed to the kitchen
                  </button>
                )}
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState title="No preorders to review" description="Dishes that guests choose for a booking appear here for your decision." />
      )}
    </>
  );
}

export function IssuesPanel({ operations, now, busy, onAction }: PanelProps) {
  if (!operations.issues.length) return null;
  return (
    <>
      <Heading title="Private reports">Only staff and the guest who wrote a report can see it.</Heading>
      <div className="staff-request-grid">
        {operations.issues.map((issue) => (
          <article key={issue.id} className="staff-request staff-operations-card">
            <div>
              <p className="staff-eyebrow">{`TABLE ${issue.tableNumber} · ${issue.category}`}</p>
              <h3>{issue.message}</h3>
              <p>{`${elapsed(issue.createdAt, now)} ago${issue.status === "acknowledged" ? " · being looked into" : ""}`}</p>
            </div>
            <div className="staff-operations-actions">
              {(issue.status === "open" ? (["acknowledged", "resolved"] as const) : (["resolved"] as const)).map((status) => (
                <button
                  key={status}
                  className="staff-secondary"
                  disabled={!!busy}
                  onClick={() => void onAction("issueUpdate", { id: issue.id, status }, `Table ${issue.tableNumber} report ${status}.`, issue.id)}
                >
                  {status === "acknowledged" ? "Acknowledge" : "Resolve"}
                </button>
              ))}
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
