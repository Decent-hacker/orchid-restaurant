"use client";

import { useEffect, useState } from "react";
import { bookingApi } from "@/lib/client/api";
import {
  type BookingPolicy,
  formatTime,
  RESERVATION_STATUSES,
  type StaffBooking,
  todayInKolkata,
  TRANSITIONS,
} from "@/lib/shared/booking";
import { PolicyFields } from "./PolicyFields";

const PAGE = 50;


/** Staff view of bookings: rules at the top, then a searchable list with the allowed next steps. */
export function ReservationDesk() {
  const [policy, setPolicy] = useState<BookingPolicy | null>(null);
  const [version, setVersion] = useState(0);
  const [formsOpen, setFormsOpen] = useState(true);
  const [rows, setRows] = useState<StaffBooking[]>([]);
  const [more, setMore] = useState(false);
  const [day, setDay] = useState("");
  const [upcoming, setUpcoming] = useState(false);
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    bookingApi<{ policy: BookingPolicy; version: number; formsOpen: boolean }>("reservationAdminConfig")
      .then((config) => {
        if (!active) return;
        setPolicy(config.policy);
        setVersion(config.version);
        setFormsOpen(config.formsOpen);
      })
      .catch(() => {
        if (active) setError("Could not load booking settings.");
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      bookingApi<{ rows: StaffBooking[]; more: boolean }>("reservationAdminList", {
        day,
        upcoming,
        status,
        search,
        offset,
      })
        .then((result) => {
          if (!active) return;
          setRows(result.rows);
          setMore(result.more);
        })
        .catch(() => {
          if (active) setError("Could not load reservations.");
        });
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [day, status, search, upcoming, offset, reload]);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Please retry.");
    } finally {
      // Reload even after a refusal, so the desk shows what another person changed.
      setReload((current) => current + 1);
      setBusy(false);
    }
  }
  const saveSettings = () =>
    run(async () => {
      const saved = await bookingApi<{ version: number }>("reservationAdminSave", { policy, version });
      setVersion(saved.version);
      setNotice("Booking settings saved.");
    });
  return (
    <section className="reservation-admin">
      <h2>Table reservations</h2>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {policy?.enabled && !formsOpen && (
        <p role="alert">
          Guests still see online booking as closed, because the bot check (Cloudflare Turnstile) is not set up. Without
          it a program could fill every table.
        </p>
      )}
      {policy && (
        <details>
          <summary>Booking settings and tables</summary>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void saveSettings();
            }}
          >
            <PolicyFields policy={policy} onChange={setPolicy} />
            <button className="staff-primary" disabled={busy}>
              Save settings
            </button>
          </form>
        </details>
      )}
      <div className="booking-grid">
        <label>
          Search name, phone or reference
          <input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setOffset(0);
            }}
          />
        </label>
        <label>
          Date
          <input
            type="date"
            value={day}
            onChange={(event) => {
              setDay(event.target.value);
              setOffset(0);
            }}
          />
        </label>
        <label>
          Status
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setOffset(0);
            }}
          >
            <option value="">All statuses</option>
            {RESERVATION_STATUSES.map((entry) => (
              <option key={entry}>{entry}</option>
            ))}
          </select>
        </label>
      </div>
      <div>
        {["All", "Today", "Upcoming"].map((entry) => (
          <button
            key={entry}
            onClick={() => {
              setOffset(0);
              setDay(entry === "Today" ? todayInKolkata() : "");
              setUpcoming(entry === "Upcoming");
            }}
          >
            {entry}
          </button>
        ))}
        <button onClick={() => setReload((current) => current + 1)}>Refresh</button>
      </div>
      {!rows.length && <p>No matching reservations.</p>}
      {rows.map((row) => (
        <article key={row.id}>
          <h3>
            {row.name}
            {" · "}
            {row.guests}
            {" guests"}
          </h3>
          <p>
            {row.day}
            {" · "}
            {formatTime(row.start)}
            {" IST · Table "}
            {row.place}
            {" · "}
            {row.status}
          </p>
          <p>
            {row.id}
            {" · "}
            {row.phone}
            {row.email && ` · ${row.email}`}
          </p>
          <p>{row.notes}</p>
          {(row.occasion || row.seating) && <p>{[row.occasion, row.seating].filter(Boolean).join(" · ")}</p>}
          {TRANSITIONS[row.status]?.map((entry) => (
            <button
              key={entry}
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await bookingApi("reservationAdminStatus", {
                    id: row.id,
                    revision: row.revision,
                    status: entry,
                  });
                })
              }
            >
              {entry}
            </button>
          ))}
        </article>
      ))}
      <div>
        {offset > 0 && <button onClick={() => setOffset(offset - PAGE)}>Previous</button>}
        {more && <button onClick={() => setOffset(offset + PAGE)}>Next</button>}
      </div>
    </section>
  );
}
