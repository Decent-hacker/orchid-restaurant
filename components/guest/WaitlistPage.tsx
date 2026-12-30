"use client";

import { type FormEvent, useEffect, useState } from "react";
import { bookingApi, errorMessage } from "@/lib/client/api";
import { holdMinutesLeft, WAITLIST_CLOSED, type WaitEntry } from "@/lib/shared/operations";
import { HumanCheck } from "../HumanCheck";
import { PrivatePage, usePrivateCode } from "./PrivatePage";

/** Join form without a code, private status page with one. */
export function WaitlistPage({ siteKey, open }: { siteKey: string | null; open: boolean }) {
  const key = usePrivateCode();
  const [entry, setEntry] = useState<WaitEntry | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [challengeToken, setChallengeToken] = useState("");
  const [challengeRound, setChallengeRound] = useState(0);
  useEffect(() => {
    if (!key) return;
    let current = true;
    const load = () => {
      if (document.hidden) return;
      setNow(Date.now());
      bookingApi<{ entry: WaitEntry }>("waitlistStatus", { key })
        .then((result) => {
          if (!current) return;
          setEntry(result.entry);
          setError("");
        })
        .catch((caught: unknown) => current && setError(errorMessage(caught)));
    };
    load();
    const timer = setInterval(load, 10_000);
    document.addEventListener("visibilitychange", load);
    return () => {
      current = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [key]);
  async function send(action: string, body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      setEntry((await bookingApi<{ entry: WaitEntry }>(action, body)).entry);
      return true;
    } catch (caught) {
      setError(errorMessage(caught));
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (siteKey && !challengeToken) {
      setError("The security check is still running. Please wait a moment and try again.");
      return;
    }
    const form = Object.fromEntries(new FormData(event.currentTarget));
    const code = crypto.randomUUID();
    if (await send("waitlistJoin", { ...form, guests: Number(form.guests), key: code, challengeToken })) window.location.hash = code;
    else setChallengeRound((current) => current + 1); // Each token works once.
  }
  const minutes = entry?.offerExpiresAt ? holdMinutesLeft(entry.offerExpiresAt, now) : 0;
  return (
    <PrivatePage title={key ? "Your place in line" : "Join the waitlist"}>
      {key === "" && !open && <p>{WAITLIST_CLOSED}</p>}
      {key === "" && open && (
        <form onSubmit={(event) => void join(event)}>
          <p>For guests at the restaurant now. Keep this page open: we do not send messages.</p>
          <label>
            Name
            <input name="name" autoComplete="name" required maxLength={100} />
          </label>
          <label>
            Mobile number
            <input type="tel" name="phone" autoComplete="tel" required pattern="[+]?[1-9][0-9]{9,14}" placeholder="10 digits or include country code" />
          </label>
          <label>
            Guests
            <input type="number" name="guests" required min={1} max={100} defaultValue={2} />
          </label>
          <label>
            Seating request (optional)
            <input name="seating" maxLength={60} />
          </label>
          {siteKey && <HumanCheck key={challengeRound} siteKey={siteKey} action="waitlist" onToken={setChallengeToken} />}
          <button className="home-solid" disabled={busy}>
            {busy ? "Please wait…" : "Join the waitlist"}
          </button>
        </form>
      )}
      {key && entry && (
        <>
          <p>
            <strong>{entry.name}</strong>
            {` · ${entry.guests} guests`}
          </p>
          <p role="status" className="private-page-status">
            {entry.status === "waiting" && (entry.ahead ? `${entry.ahead} ${entry.ahead === 1 ? "party is" : "parties are"} ahead of you.` : "You’re next.")}
            {entry.status === "offered" && `Table ${entry.table} is ready. We’ll keep it for ${minutes} more ${minutes === 1 ? "minute" : "minutes"}. Please see the team now.`}
            {entry.status === "seated" && `You’re at table ${entry.table}. Enjoy your meal.`}
            {entry.status === "completed" && "Thank you for visiting Orchid."}
            {entry.status === "expired" && "Your table was released because the 15 minutes passed."}
            {entry.status === "left" && "You’ve left the waitlist."}
          </p>
          {["waiting", "offered"].includes(entry.status) && (
            <button
              className="home-outline"
              disabled={busy}
              onClick={() => {
                if (window.confirm("Leave the waitlist?")) void send("waitlistLeave", { key });
              }}
            >
              Leave the waitlist
            </button>
          )}
          {["expired", "left"].includes(entry.status) && (
            <button className="home-solid" disabled={busy} onClick={() => void send("waitlistRejoin", { key })}>
              Join again at the end of the line
            </button>
          )}
          <small>This page updates every 10 seconds. Its link is private to your party.</small>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </PrivatePage>
  );
}
