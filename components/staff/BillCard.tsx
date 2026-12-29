"use client";

import { CreditCard } from "lucide-react";
import { formatPrice } from "@/lib/shared/money";
import type { StaffSession, StaffState } from "@/lib/shared/types";
import { PartyList } from "./PartyList";
import type { StaffAction } from "./parts";

export function BillCard({
  session,
  data,
  busy,
  onAction,
}: {
  session: StaffSession;
  data: StaffState;
  busy: string;
  onAction: StaffAction;
}) {
  const active = data.orders.filter((order) => order.sessionId === session.id && order.status !== "cancelled");
  const shares = data.shares.filter((share) => share.sessionId === session.id);
  const foodPaise = active.reduce((sum, order) => sum + Math.round(order.total * 100), 0);
  const food = foodPaise / 100;
  const totalPaise = foodPaise + Math.round((session.tip + session.tax) * 100);
  const total = totalPaise / 100;
  const perPerson = shares.length
    ? Math.max(...shares.map((share) => share.amount))
    : Math.ceil(totalPaise / session.split) / 100;
  const allServed = active.length > 0 && active.every((order) => order.status === "served");
  const canClose = session.status === "paid" || active.length === 0;
  const cashRequested = session.paymentRequested && session.paymentMethod === "cash";
  const hasShares = shares.length > 0;
  /** Nobody has paid or said they paid, so the table may still order more. */
  const canReopen =
    session.party.length > 0 &&
    session.status === "open" &&
    session.paymentRequested &&
    session.paymentMethod !== "razorpay" &&
    shares.every((share) => share.status === "open" && !share.paidAt && !share.method);
  /** An unpaid bill must not keep the next guests from the table. */
  const canFree = session.party.length > 0 && session.status === "open" && active.length > 0 &&
    (!session.guestsLeft || !session.paymentRequested || shares.some((share) => share.status === "open"));
  const onlinePending = session.paymentRequested && session.paymentMethod === "razorpay";
  const label =
    session.status === "paid"
      ? "Paid"
      : hasShares
        ? "Individual payments"
        : cashRequested
          ? "Cash requested"
          : onlinePending
            ? "Online checkout pending"
            : session.paymentRequested
              ? "Payment requested"
              : "Dining";
  return (
    <article className="staff-session-card">
      <div className="staff-order-header">
        <div>
          <p className="staff-eyebrow">
            {"TABLE "}
            {session.tableNumber}
          </p>
          <h3>
            {"Bill "}
            {session.id.slice(-6).toUpperCase()}
          </h3>
        </div>
        <span className={`staff-status ${session.status === "paid" ? "served" : "submitted"}`}>{label}</span>
      </div>
      <PartyList session={session} busy={busy} onAction={onAction} />
      <div className="staff-bill-rows">
        <p>
          <span>Food subtotal</span>
          <strong>{formatPrice(food)}</strong>
        </p>
        <p>
          <span>Optional tip</span>
          <strong>{formatPrice(session.tip)}</strong>
        </p>
        {session.tax > 0 && (
          <p>
            <span>Tax</span>
            <strong>{formatPrice(session.tax)}</strong>
          </p>
        )}
        <p className="staff-bill-total">
          <span>Total</span>
          <strong>{formatPrice(total)}</strong>
        </p>
        <p>
          <span>
            {"Split "}
            {session.split}
            {" way"}
            {session.split > 1 ? "s" : ""}
          </span>
          <strong>
            {"Up to "}
            {formatPrice(perPerson)}
            {" each"}
          </strong>
        </p>
      </div>
      {session.status !== "paid" && session.guestsLeft && (
        <p className="staff-payment-note">
          These guests left without paying. Their table is free for others, and this bill stays here until it is paid.
        </p>
      )}
      {session.status !== "paid" && cashRequested && (
        <>
          <p className="staff-payment-note">
            {allServed
              ? "Receive the cash before confirming payment."
              : "Serve every active order before confirming payment."}
          </p>
          <button
            className="staff-primary"
            disabled={!!busy || !allServed}
            onClick={() => {
              if (
                window.confirm(
                  `Confirm ${formatPrice(total)} cash was received for this guest? This marks the bill paid.`,
                )
              ) {
                void onAction(
                  "settle",
                  {
                    sessionId: session.id,
                  },
                  "Payment confirmed. Guest receipt and rewards updated.",
                  session.id,
                );
              }
            }}
          >
            <CreditCard size={16} />
            {" Confirm cash received"}
          </button>
        </>
      )}
      {session.status !== "paid" && onlinePending && (
        <button
          className="staff-secondary"
          disabled={!!busy}
          onClick={() =>
            void onAction(
              "reconcilePayment",
              {
                sessionId: session.id,
              },
              "Provider payment status checked.",
              session.id,
            )
          }
        >
          Check provider payment status
        </button>
      )}
      {session.status !== "paid" && onlinePending && (
        <p className="staff-payment-note">
          Online checkout is pending. The bill becomes paid only after Razorpay capture is verified by the
          server. Refresh to check for reconciliation; do not collect or confirm cash against this checkout.
        </p>
      )}
      {session.status !== "paid" &&
        session.paymentRequested &&
        !cashRequested &&
        !onlinePending &&
        !hasShares && (
          <p className="staff-payment-note">
            Payment is awaiting verification. No cash confirmation is available for this payment method.
          </p>
        )}
      {shares.length > 0 && (
        <div className="staff-shares">
          {shares.map((share) => (
            <div key={share.id} className="staff-share">
              <strong>
                {share.name}
                {" · "}
                {formatPrice(share.amount)}
              </strong>
              <p>
                {share.paidAt
                  ? "Paid"
                  : share.method === "razorpay"
                    ? "Online verification pending"
                    : share.status === "requested"
                      ? `${share.method} · verify receipt`
                      : "Awaiting guest"}
                {share.reference && ` · Ref: ${share.reference}`}
              </p>
              {!share.paidAt && share.referenceUsed && (
                <p role="alert">
                  <strong>This reference was also given for another share.</strong> Find a separate transfer in the
                  restaurant’s own bank account before confirming.
                </p>
              )}
              {!share.paidAt && share.status === "requested" && (
                <button
                  className="staff-secondary"
                  disabled={!!busy || !allServed}
                  onClick={() => {
                    if (
                      window.confirm(`Confirm receipt of ${formatPrice(share.amount)} from ${share.name}?`)
                    ) {
                      void onAction(
                        "settleShare",
                        {
                          shareId: share.id,
                        },
                        "Guest share confirmed.",
                        share.id,
                      );
                    }
                  }}
                >
                  Confirm this share received
                </button>
              )}
              {!share.paidAt && share.method === "razorpay" && (
                <button
                  className="staff-secondary"
                  disabled={!!busy}
                  onClick={() =>
                    void onAction(
                      "reconcilePayment",
                      {
                        shareId: share.id,
                      },
                      "Provider payment status checked.",
                      share.id,
                    )
                  }
                >
                  Check provider payment
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {canReopen && (
        <button
          className="staff-secondary"
          disabled={!!busy}
          onClick={() => {
            if (window.confirm("Let this table order again? The request for the bill is taken back, and guests ask for it again later.")) {
              void onAction("billReopen", { sessionId: session.id }, `Table ${session.tableNumber} can order again.`, session.id);
            }
          }}
        >
          Let guests order again
        </button>
      )}
      {canFree && (
        <button
          className="staff-secondary"
          disabled={!!busy}
          onClick={() => {
            if (window.confirm(`Free table ${session.tableNumber} for new guests? This bill of ${formatPrice(total)} stays under Payments until it is paid.`)) {
              void onAction("guestsLeft", { sessionId: session.id }, `Table ${session.tableNumber} is free. The unpaid bill is under Payments.`, session.id);
            }
          }}
        >
          Guests left without paying
        </button>
      )}
      {canClose && (
        <button
          className="staff-secondary"
          disabled={!!busy}
          onClick={() => {
            if (
              window.confirm(
                "Close this guest session and release their table access? Paid bills remain in the database.",
              )
            ) {
              void onAction(
                "resetTable",
                {
                  sessionId: session.id,
                },
                "Guest session closed.",
                session.id,
              );
            }
          }}
        >
          Close guest session
        </button>
      )}
    </article>
  );
}
