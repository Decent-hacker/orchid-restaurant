"use client";

import { useEffect, useState } from "react";
import { bookingApi, errorMessage } from "@/lib/client/api";
import { type Booking, formatTime } from "@/lib/shared/booking";
import { PrivatePage, usePrivateCode } from "./PrivatePage";

interface Arrival {
  booking: Booking;
  arrived: boolean;
}

/** Opened from the guest's private link or QR. Looking is safe; only the button checks the party in. */
export function ArrivalPage() {
  const token = usePrivateCode();
  const [arrival, setArrival] = useState<Arrival | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!token) return;
    let current = true;
    bookingApi<Arrival>("checkIn", { token })
      .then((result) => current && setArrival(result))
      .catch((caught: unknown) => current && setError(errorMessage(caught)));
    return () => {
      current = false;
    };
  }, [token]);
  async function confirm() {
    setBusy(true);
    setError("");
    try {
      setArrival(await bookingApi<Arrival>("checkIn", { token, confirm: true }));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  return (
    <PrivatePage title={arrival?.arrived ? "Welcome. The team knows you’re here." : "We’re expecting you"}>
      {arrival && (
        <>
          <p>
            <strong>{arrival.booking.name}</strong>
            {` · ${arrival.booking.guests} guests`}
            <br />
            {`${arrival.booking.day} at ${formatTime(arrival.booking.start)} IST`}
            <br />
            {`Booking ${arrival.booking.id}`}
          </p>
          {arrival.arrived ? (
            <p>Please wait at the entrance. A team member will take you to your table.</p>
          ) : (
            <button className="home-solid" disabled={busy} onClick={() => void confirm()}>
              {busy ? "Please wait…" : "We’ve arrived"}
            </button>
          )}
        </>
      )}
      {!arrival && !error && <p>{token === "" ? "Open this page from your private check-in link." : "Finding your booking…"}</p>}
      {error && <p role="alert">{error}</p>}
    </PrivatePage>
  );
}
