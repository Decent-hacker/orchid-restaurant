"use client";

import { useState } from "react";
import { errorMessage, guestApi } from "@/lib/client/api";
import { formatRupees } from "@/lib/shared/money";
import type { BillShare, GuestOrder } from "@/lib/shared/types";

const shareStatus = (share: BillShare) => {
  if (share.paidAt) return "Paid · confirmed";
  if (share.status === "requested") return "Payment requested · awaiting staff verification";
  if (share.method === "razorpay") return "Online checkout pending · payment unconfirmed";
  return "Unpaid";
};

/** Separate balances for each guest at the table. */
export function SharePayments({
  token,
  shares,
  count,
  tip,
  balance,
  locked,
  orders,
  bank,
  online,
  onRefresh,
  onCheckout,
}: {
  token: string;
  shares: BillShare[];
  count: number;
  tip: number;
  balance: number;
  locked: boolean;
  orders: GuestOrder[];
  bank: string | null;
  online: boolean;
  onRefresh: () => Promise<void>;
  onCheckout: (shareId: string) => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [names, setNames] = useState(() => Array.from({ length: 12 }, (_, index) => `Guest ${index + 1}`));
  const [byDish, setByDish] = useState(false);
  const [payers, setPayers] = useState<Record<string, number>>({});
  const [references, setReferences] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const allServed = orders.length > 0 && orders.every((order) => order.status === "served");
  const lines = orders.flatMap((order) => order.items);

  async function submit(action: string, body: Record<string, unknown>) {
    setBusy(action);
    setError("");
    try {
      await guestApi(token, action, body);
      await onRefresh();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy("");
    }
  }
  const createBalances = () =>
    submit("splitBill", {
      tip,
      names: names.slice(0, count),
      ...(byDish && {
        assignments: lines.map((line) => ({ lineId: line.id, guest: Math.min(payers[line.id] ?? 0, count - 1) })),
      }),
    });

  if (!shares.length && ((count < 2 && !bank) || locked)) return null;
  return (
    <section className="dine-share-payments">
      <h3>Everyone can pay their share.</h3>
      {shares.length ? (
        <>
          <p>
            {"Remaining table balance: "}
            <strong>{formatRupees(balance)}</strong>. Each payment needs staff confirmation or verified
            provider capture.
          </p>
          {shares.map((share) => (
            <article key={share.id} className="dine-share-card">
              <div>
                <h4>{share.name}</h4>
                <strong>{formatRupees(share.amount)}</strong>
              </div>
              <p>{shareStatus(share)}</p>
              {!share.paidAt && (
                <>
                  {!share.method && (
                    <button
                      className="dine-outline dine-full"
                      disabled={!!busy}
                      onClick={() => void submit("sharePayment", { shareId: share.id, method: "cash" })}
                    >
                      {"Request cash collection for "}
                      {share.name}
                    </button>
                  )}
                  {bank && !share.method && (
                    <details>
                      <summary>Pay by bank transfer</summary>
                      <p className="dine-bank-details">{bank}</p>
                      <label className="dine-field">
                        Transfer reference
                        <input
                          maxLength={100}
                          value={references[share.id] ?? ""}
                          onChange={(event) =>
                            setReferences((current) => ({ ...current, [share.id]: event.target.value }))
                          }
                        />
                      </label>
                      <button
                        className="dine-outline dine-full"
                        disabled={!!busy || !references[share.id]?.trim()}
                        onClick={() =>
                          void submit("sharePayment", {
                            shareId: share.id,
                            method: "bank",
                            reference: references[share.id],
                          })
                        }
                      >
                        Ask staff to verify transfer
                      </button>
                    </details>
                  )}
                  {online && (!share.method || share.method === "razorpay") && (
                    <>
                      <button
                        className="dine-outline dine-full"
                        disabled={!!busy}
                        onClick={() => void onCheckout(share.id)}
                      >
                        {share.method ? "Resume" : "Pay"} {share.name}’s share online
                      </button>
                      {share.method === "razorpay" && (
                        <button
                          className="dine-text-button"
                          disabled={!!busy}
                          onClick={() => void submit("checkPayment", { shareId: share.id })}
                        >
                          Check provider payment status
                        </button>
                      )}
                    </>
                  )}
                </>
              )}
            </article>
          ))}
        </>
      ) : (
        <>
          <p>
            Create exact individual balances, with any rounding difference distributed one paise at a time.
          </p>
          <button
            className="dine-outline dine-full"
            onClick={() => setExpanded(!expanded)}
            aria-expanded={expanded}
          >
            {expanded ? "Hide guest names" : "Set up individual payments"}
          </button>
          {expanded && (
            <>
              <p className="dine-small">
                This locks the current food bill, tip and guest names. Every active dish must be served before
                creating separate balances.
              </p>
              {names.slice(0, count).map((name, index) => (
                <label key={index} className="dine-field">
                  {"Guest "}
                  {index + 1}
                  {" name"}
                  <input
                    maxLength={40}
                    value={name}
                    onChange={(event) =>
                      setNames((current) =>
                        current.map((entry, position) => (position === index ? event.target.value : entry)),
                      )
                    }
                  />
                </label>
              ))}
              {count > 1 && lines.length > 1 && (
                <label className="dine-field">
                  How to divide it
                  <select
                    value={byDish ? "dish" : "equal"}
                    onChange={(event) => setByDish(event.target.value === "dish")}
                  >
                    <option value="equal">Equal parts</option>
                    <option value="dish">By dish, tip shared in proportion</option>
                  </select>
                </label>
              )}
              {byDish &&
                count > 1 &&
                lines.map((line) => (
                  <label key={line.id} className="dine-field">
                    {`${line.quantity} × ${line.name} · ${formatRupees(line.total)}`}
                    <select
                      value={Math.min(payers[line.id] ?? 0, count - 1)}
                      onChange={(event) =>
                        setPayers((current) => ({ ...current, [line.id]: Number(event.target.value) }))
                      }
                    >
                      {names.slice(0, count).map((name, index) => (
                        <option key={index} value={index}>
                          {name || `Guest ${index + 1}`}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              <button
                className="dine-primary dine-full"
                disabled={!!busy || !allServed}
                onClick={() => void createBalances()}
              >
                {busy ? "Creating split…" : "Create separate balances"}
              </button>
            </>
          )}
        </>
      )}
      {error && (
        <p className="dine-inline-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
