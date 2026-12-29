"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { ApiError, bookingApi } from "@/lib/client/api";
import { type Booking, formatTime, todayInKolkata } from "@/lib/shared/booking";
import type { Feature } from "@/lib/shared/operations";
import { HumanCheck } from "../HumanCheck";
import { BookingExtras, OccasionFields } from "./BookingExtras";

/** Books a table, or finds, moves and cancels an existing booking. */
export function BookingDialog({ close }: { close: () => void }) {
  const [mode, setMode] = useState<"new" | "manage" | "move">("new");
  const [day, setDay] = useState(todayInKolkata());
  const [guests, setGuests] = useState(2);
  const [start, setStart] = useState("");
  const [slots, setSlots] = useState<number[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [features, setFeatures] = useState<Feature[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [booking, setBooking] = useState<Booking | null>(null);
  const [reference, setReference] = useState("");
  const [code, setCode] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [siteKey, setSiteKey] = useState<string | null>(null);
  const [challengeToken, setChallengeToken] = useState("");
  const [challengeRound, setChallengeRound] = useState(0);
  const createKey = useRef("");
  const submitting = useRef(false);
  useEffect(() => {
    if (mode === "manage" || (booking && mode !== "move")) return;
    let current = true;
    const timer = setTimeout(() => {
      setSlots([]);
      setStart("");
      setLoadingSlots(true);
      setError("");
      bookingApi<{ slots: number[]; enabled: boolean; challengeKey: string | null; features: Feature[] }>("reservationSlots", {
        day,
        guests,
        ...(mode === "move" && { id: reference, key: code }),
      })
        .then((result) => {
          if (!current) return;
          setSlots(result.slots);
          setEnabled(result.enabled);
          setSiteKey(result.challengeKey);
          setFeatures(result.features);
        })
        .catch(() => {
          if (current) setError("Could not load times. Please retry.");
        })
        .finally(() => {
          if (current) setLoadingSlots(false);
        });
    }, 100);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [day, guests, mode, booking, attempt, reference, code]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const contact = Object.fromEntries(new FormData(event.currentTarget));
    createKey.current ||= crypto.randomUUID();
    const isNew = mode === "new";
    if (isNew && siteKey && !challengeToken) {
      setError("The security check is still running. Please wait a moment and try again.");
      return;
    }
    await run(async () => {
      if (isNew) setChallengeRound((current) => current + 1); // Each token works once.
      const result = await bookingApi<{ booking: Booking }>(
        isNew ? "reservationCreate" : mode === "move" ? "reservationMove" : "reservationGet",
        {
          ...contact,
          ...(isNew && { challengeToken }),
          key: isNew ? createKey.current : code,
          id: reference,
          day,
          start: Number(start),
          guests,
        },
      );
      setBooking(result.booking);
      setReference(result.booking.id);
      if (isNew) setCode(createKey.current);
      setMode("manage");
    });
  }
  async function run(work: () => Promise<void>) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Please retry.");
      // The server sends the times that are still free when a slot has just been taken.
      if (caught instanceof ApiError && Array.isArray(caught.payload.slots)) {
        setSlots(caught.payload.slots as number[]);
        setStart("");
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="orchid-booking">
      <h2 id="booking-title">
        {booking && mode !== "move"
          ? "Your reservation"
          : mode === "manage"
            ? "Find your booking"
            : mode === "move"
              ? "Change your time"
              : "Book a table"}
      </h2>
      <p>Orchid Restaurant · Karma Complex, Bihar Sharif</p>
      {booking && mode !== "move" ? (
        <>
          <p>
            <strong>{booking.name}</strong>
            {" · "}
            {booking.guests}
            {" guests"}
            <br />
            {booking.day}
            {" at "}
            {formatTime(booking.start)}
            {" IST"}
            <br />
            {"Table "}
            {booking.place}
            {" · "}
            {booking.status}
          </p>
          <p>
            {"Booking reference "}
            <strong>{booking.id}</strong>
            <br />
            {"Private management code "}
            <code>{code}</code>
          </p>
          <small>Save both codes to manage this reservation after closing this window.</small>
          <BookingExtras booking={booking} code={code} features={features} />
          {["pending", "confirmed"].includes(booking.status) && (
            <>
              <button
                className="home-outline"
                disabled={busy}
                onClick={() => {
                  setGuests(booking.guests);
                  setDay(booking.day);
                  setMode("move");
                }}
              >
                Reschedule
              </button>
              <button
                className="home-outline"
                disabled={busy}
                onClick={() => {
                  if (!window.confirm("Cancel this reservation?")) return;
                  void run(async () => {
                    const result = await bookingApi<{ booking: Booking }>("reservationCancel", {
                      id: reference,
                      key: code,
                    });
                    setBooking(result.booking);
                  });
                }}
              >
                Cancel reservation
              </button>
            </>
          )}
          <button className="home-solid" onClick={close}>
            Back to home
          </button>
        </>
      ) : (
        <form onSubmit={(event) => void submit(event)}>
          {mode === "manage" ? (
            <>
              <label>
                Booking reference
                <input
                  required
                  value={reference}
                  onChange={(event) => setReference(event.target.value.trim().toUpperCase())}
                />
              </label>
              <label>
                Private management code
                <input required value={code} onChange={(event) => setCode(event.target.value.trim())} />
              </label>
            </>
          ) : (
            <>
              <label>
                Reservation date
                <input
                  type="date"
                  required
                  min={todayInKolkata()}
                  value={day}
                  onChange={(event) => {
                    setStart("");
                    setDay(event.target.value);
                  }}
                />
              </label>
              <label>
                Guests
                <input
                  type="number"
                  required
                  min={1}
                  max={100}
                  value={guests || ""}
                  disabled={mode === "move"}
                  onChange={(event) => {
                    setStart("");
                    setGuests(Number(event.target.value));
                  }}
                />
              </label>
              <label>
                Available times (IST)
                <select
                  required
                  disabled={!slots.length || loadingSlots}
                  value={start}
                  onChange={(event) => setStart(event.target.value)}
                >
                  <option value="">
                    {loadingSlots
                      ? "Checking availability…"
                      : slots.length
                        ? "Choose a time"
                        : enabled
                          ? "No times available"
                          : "Online bookings are closed"}
                  </option>
                  {slots.map((slot) => (
                    <option key={slot} value={slot}>
                      {formatTime(slot)}
                    </option>
                  ))}
                </select>
              </label>
              {!loadingSlots && !slots.length && (
                <p>
                  {enabled ? "Try another date or call us." : "For a reservation, call Orchid."}{" "}
                  <a href="tel:+919128818825">+91 91288 18825</a>
                </p>
              )}
              {mode === "new" && (
                <>
                  <label>
                    Name
                    <input name="name" autoComplete="name" required maxLength={100} />
                  </label>
                  <label>
                    Mobile number
                    <input
                      type="tel"
                      name="phone"
                      autoComplete="tel"
                      required
                      pattern="[+]?[1-9][0-9]{9,14}"
                      placeholder="10 digits or include country code"
                    />
                  </label>
                  <label>
                    Email (optional)
                    <input type="email" autoComplete="email" name="email" maxLength={254} />
                  </label>
                  <label>
                    Special requests (optional)
                    <textarea name="notes" maxLength={500} />
                  </label>
                  {features.includes("arrival") && <OccasionFields />}
                  {siteKey && <HumanCheck key={challengeRound} siteKey={siteKey} action="booking" onToken={setChallengeToken} />}
                </>
              )}
            </>
          )}
          <button className="home-solid" disabled={busy || (mode !== "manage" && (!start || loadingSlots))}>
            {busy
              ? "Please wait…"
              : mode === "new"
                ? "Reserve table"
                : mode === "manage"
                  ? "Find reservation"
                  : "Save new time"}
          </button>
          <button
            type="button"
            className="home-outline"
            disabled={busy}
            onClick={() => {
              setError("");
              setMode(mode === "new" || mode === "move" ? "manage" : "new");
            }}
          >
            {mode === "new"
              ? "Manage an existing reservation"
              : mode === "move"
                ? "Keep current time"
                : "Make a reservation"}
          </button>
          {mode === "new" && features.includes("waitlist") && (
            <p>
              {"Already at the restaurant? "}
              <a href="/waitlist">Join the waitlist</a>
            </p>
          )}
        </form>
      )}
      {error && (
        <div role="alert">
          {error}{" "}
          {mode !== "manage" && (
            <button onClick={() => setAttempt((current) => current + 1)}>Refresh times</button>
          )}
        </div>
      )}
    </div>
  );
}
