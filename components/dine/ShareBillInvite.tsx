"use client";

import { useState } from "react";
import { errorMessage, guestApi } from "@/lib/client/api";

/** At a shared table the invite is the host's yes in advance, so only the host has one to give. */
export function ShareBillInvite({ token, party }: { token: string; party: "host" | "guest" | null }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function createInvite() {
    setBusy(true);
    setError("");
    try {
      const { code: created } = await guestApi<{ code: string }>(token, "invite", {});
      setCode(created);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  if (party === "guest")
    return (
      <section className="dine-utility">
        <h3>One table. One shared bill.</h3>
        <p>You are already on this table’s bill. The guest who opened the table can invite others. They can also scan the table’s QR code and wait for a yes.</p>
      </section>
    );
  return (
    <section className="dine-utility">
      <h3>One table. One shared bill.</h3>
      <p>
        Invite guests at your table to see the same orders and pay individual balances from their own phones.
      </p>
      <p>
        Share this code only with your dining group. Invited guests can order and manage the shared bill;
        staff controls remain protected.
      </p>
      {code && (
        <div className="dine-game-code">
          {"Shared bill invite code "}
          <strong>{code}</strong>
        </div>
      )}
      <button
        className="dine-primary dine-full"
        disabled={!token || busy}
        onClick={() => void createInvite()}
      >
        {busy ? "Preparing…" : code ? "Replace invite code" : "Create a shared bill invite"}
      </button>
      <p className="dine-small">
        Guests choose this table and enter the code in the table dialog. Replacing the code prevents new joins
        using the old code; it does not remove guests who already joined. Invitations expire after{" "}
        {party ? "30 minutes" : "24 hours"} or settlement.
      </p>
      {error && (
        <p className="dine-inline-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
