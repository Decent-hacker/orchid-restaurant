"use client";

import { Check, Heart, LoaderCircle, ReceiptText } from "lucide-react";
import { combineLines } from "@/lib/shared/bill";
import { formatPrice } from "@/lib/shared/money";
import { HumanCheck } from "../HumanCheck";
import { SharePayments } from "./SharePayments";
import type { Dining } from "./useDining";

export function BillPanel({ dining }: { dining: Dining }) {
  const {
    act,
    activeOrders,
    amountDue,
    billTip,
    billTotal,
    busy,
    challengeRound,
    comment,
    downloadReceipt,
    downloading,
    emailSent,
    onlinePending,
    paid,
    payOnline,
    paying,
    paymentRequested,
    perPerson,
    rating,
    receiptEmail,
    refresh,
    reviewed,
    setChallengeToken,
    setComment,
    setEmailSent,
    setRating,
    setReceiptEmail,
    setReviewed,
    setSplit,
    setTab,
    setTableChoice,
    setTableOpen,
    setTip,
    shares,
    split,
    splitCount,
    state,
    subtotal,
    table,
    tax,
    tip,
    token,
  } = dining;
  // One table, one bill: the same dish from two guests is one row, and no row says who ordered it.
  const paise = (amount: number) => Math.round(amount * 100);
  const rows = state?.party
    ? [
        {
          id: "table",
          items: combineLines(
            activeOrders.flatMap((order) => order.items),
            (item) => item.unitPrice,
            (into, item) => ({ ...into, total: (paise(into.total) + paise(item.total)) / 100 }),
          ),
        },
      ]
    : activeOrders;
  return (
    <section className="dine-state-section">
      <div className="dine-section-heading">
        <div>
          <span className="dine-eyebrow">THE LAST LITTLE DETAIL</span>
          <h2>
            {"Good food. "}
            <em>Simply settled.</em>
          </h2>
        </div>
      </div>
      {activeOrders.length ? (
        <div className="dine-bill-layout">
          <article className="dine-bill">
            <div className="dine-bill-brand">
              orchid
              <span>
                {"TABLE "}
                {table}
              </span>
            </div>
            <h3>Your bill</h3>
            {rows.map((order) => (
              <div key={order.id} className="dine-bill-order">
                {order.items.map((item) => (
                  <div key={item.id}>
                    <span>
                      {item.quantity}
                      {" × "}
                      {item.name}
                      <small>
                        {item.portion}
                        {" portion"}
                      </small>
                    </span>
                    <strong>{formatPrice(item.total)}</strong>
                  </div>
                ))}
              </div>
            ))}
            <div className="dine-bill-row">
              <span>Food subtotal</span>
              <strong>{formatPrice(subtotal)}</strong>
            </div>
            {tax > 0 && (
              <div className="dine-bill-row">
                <span>Tax</span>
                <strong>{formatPrice(tax)}</strong>
              </div>
            )}
            <div className="dine-bill-row">
              <span>Tip</span>
              <strong>{formatPrice(paid || paymentRequested ? billTip : Number(tip) || 0)}</strong>
            </div>
            <div className="dine-bill-total">
              <span>Total</span>
              <strong>{formatPrice(amountDue)}</strong>
            </div>
            <div className={`dine-payment-note ${paid ? "paid" : ""}`}>
              {paid ? (
                <>
                  <Check size={18} />
                  {state?.session.paymentMethod === "razorpay"
                    ? "Payment verified with the provider."
                    : "Payment confirmed by staff."}
                </>
              ) : shares.length ? (
                `Individual payments · ${formatPrice(state?.balance ?? billTotal)} remaining`
              ) : paymentRequested ? (
                onlinePending ? (
                  "Online checkout started. Awaiting verified payment. Resume checkout below or check payment status; do not pay another way."
                ) : (
                  "Cash collection requested. Awaiting staff confirmation."
                )
              ) : (
                "Unpaid · No payment has been collected."
              )}
            </div>
            <button
              className="dine-outline dine-full"
              onClick={() => void downloadReceipt()}
              disabled={downloading}
            >
              {downloading ? <LoaderCircle className="dine-spin" size={17} /> : <ReceiptText size={17} />}
              {"Download "}
              {paid ? "receipt" : "bill"}
            </button>
            {paid && (
              <div className="dine-email-receipt">
                <h4>A copy for your inbox</h4>
                {state?.integrations.emailReceipts ? (
                  <form
                    onSubmit={async (event) => {
                      event.preventDefault();
                      setEmailSent(false);
                      if (
                        await act("emailReceipt", {
                          email: receiptEmail,
                        })
                      ) {
                        setEmailSent(true);
                      }
                    }}
                  >
                    <label className="dine-field">
                      Email address
                      <input
                        type="email"
                        required
                        maxLength={254}
                        value={receiptEmail}
                        onChange={(event) => {
                          setReceiptEmail(event.target.value);
                          setEmailSent(false);
                        }}
                        autoComplete="email"
                        placeholder="you@example.com"
                      />
                    </label>
                    <button className="dine-outline dine-full" disabled={busy === "emailReceipt"}>
                      {busy === "emailReceipt" ? (
                        <LoaderCircle size={17} className="dine-spin" />
                      ) : (
                        <ReceiptText size={17} />
                      )}
                      Email my receipt
                    </button>
                    {emailSent && (
                      <p role="status" className="dine-review-success">
                        Receipt accepted by the email provider. Check your inbox.
                      </p>
                    )}
                    <p className="dine-small">
                      Your address is shared with the configured email provider to deliver this receipt.
                    </p>
                  </form>
                ) : (
                  <p className="dine-small">
                    Email delivery is not configured. You can download your receipt above.
                  </p>
                )}
              </div>
            )}
          </article>
          <div className="dine-payment-panel">
            <h3>{paid ? "Thank you for sharing your table." : "Your table. Your way."}</h3>
            {!paid && !shares.length && (
              <>
                <label className="dine-field">
                  {"A little thank you "}
                  <span>Optional tip (₹)</span>
                  <input
                    type="number"
                    min="0"
                    max="10000"
                    step="0.01"
                    value={paymentRequested ? String(billTip) : tip}
                    disabled={paymentRequested || paying}
                    onChange={(event) => setTip(event.target.value)}
                  />
                </label>
                <div className="dine-tip-choices" aria-label="Tip percentage">
                  {[0, 5, 10, 15].map((entry) => (
                    <button
                      key={entry}
                      className="dine-outline"
                      disabled={paymentRequested || paying}
                      onClick={() => setTip(String(Math.round(subtotal * entry) / 100))}
                    >
                      {entry === 0 ? "No tip" : `${entry}%`}
                    </button>
                  ))}
                </div>
                <label className="dine-field">
                  {"Split equally "}
                  <select
                    value={paymentRequested ? String(splitCount) : split}
                    disabled={paymentRequested || paying}
                    onChange={(event) => setSplit(event.target.value)}
                  >
                    {Array.from({ length: 12 }, (_, index) => index + 1).map((entry) => (
                      <option key={entry} value={entry}>
                        {entry === 1 ? "One bill" : `${entry} people`}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="dine-split-total">
                  <span>{splitCount > 1 ? "Up to, per person" : "Your total"}</span>
                  <strong>{formatPrice(perPerson)}</strong>
                </div>
                {splitCount > 1 && (
                  <p className="dine-small">
                    An equal-split preview, rounded up to the next paise. Choose individual balances below to
                    pay separately.
                  </p>
                )}
                <button
                  className="dine-primary dine-full"
                  disabled={busy === "payment" || paymentRequested || paying}
                  onClick={() =>
                    void act(
                      "payment",
                      {
                        tip: Number(tip) || 0,
                        split: Number(split),
                        method: "cash",
                      },
                      "Cash collection requested. Staff will confirm once payment is received.",
                    )
                  }
                >
                  {busy === "payment" ? (
                    <LoaderCircle size={16} className="dine-spin" />
                  ) : (
                    <ReceiptText size={17} />
                  )}{" "}
                  {paymentRequested
                    ? onlinePending
                      ? "Online checkout in progress"
                      : "Waiting for cash collection"
                    : "Request cash payment"}
                </button>
                {state?.integrations.onlinePayments ? (
                  <div className="dine-online-payment">
                    <button
                      className="dine-outline dine-full"
                      disabled={paying || busy === "payment" || (paymentRequested && !onlinePending)}
                      onClick={() => void payOnline()}
                    >
                      {paying ? <LoaderCircle size={17} className="dine-spin" /> : <ReceiptText size={17} />}{" "}
                      {paying
                        ? "Waiting for payment confirmation"
                        : onlinePending
                          ? "Resume secure checkout"
                          : "Pay online with Razorpay"}
                    </button>
                    {onlinePending && (
                      <button
                        className="dine-text-button"
                        disabled={!!busy}
                        onClick={() => void act("checkPayment", {})}
                      >
                        Check provider payment status
                      </button>
                    )}
                    <p className="dine-small">
                      Secure provider checkout. Available methods depend on the merchant account. Every dish
                      must be served before online checkout.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="dine-payment-disabled">
                      <span>Online payments unavailable</span>
                    </div>
                    <p className="dine-small">
                      The restaurant’s online payment provider is not configured. Ask the team about available
                      payment methods.
                    </p>
                  </>
                )}
              </>
            )}
            {!paid && state?.integrations.onlinePayments && state.integrations.challengeKey && (
              <HumanCheck
                key={challengeRound}
                action="checkout"
                siteKey={state.integrations.challengeKey}
                onToken={setChallengeToken}
              />
            )}
            <SharePayments
              key={state?.session.id}
              token={token}
              shares={shares}
              count={splitCount}
              tip={Number(tip) || 0}
              balance={state?.balance ?? billTotal}
              locked={paymentRequested}
              orders={activeOrders}
              bank={state?.bankTransfer ?? null}
              online={state?.integrations.onlinePayments ?? false}
              onRefresh={refresh}
              onCheckout={payOnline}
            />
            {paid && (
              <button
                className="dine-outline"
                onClick={() => {
                  setTableChoice(table);
                  setTableOpen(true);
                }}
              >
                Start a new visit
              </button>
            )}
            <div className="dine-feedback">
              <Heart size={23} strokeWidth={1} />
              <h3>How was your time with us?</h3>
              <p>
                {paid
                  ? "Your feedback stays with this private installation."
                  : "After payment is confirmed, share a little feedback about your visit."}
              </p>
              {reviewed ? (
                <p className="dine-review-success">
                  <Check size={16} />
                  {" Thank you. Your feedback has been saved."}
                </p>
              ) : (
                <>
                  <label className="dine-field">
                    Your rating
                    <select value={rating} onChange={(event) => setRating(Number(event.target.value))}>
                      {[5, 4, 3, 2, 1].map((entry) => (
                        <option key={entry} value={entry}>
                          {entry}
                          {" out of 5"}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="dine-field">
                    Anything you’d like to share?
                    <textarea
                      maxLength={1000}
                      value={comment}
                      onChange={(event) => setComment(event.target.value)}
                      placeholder="Tell us about your meal…"
                    />
                  </label>
                  <button
                    className="dine-outline"
                    disabled={busy === "review" || !paid}
                    onClick={async () => {
                      if (
                        await act("review", {
                          rating,
                          comment,
                        })
                      ) {
                        setReviewed(true);
                      }
                    }}
                  >
                    Save feedback
                  </button>
                </>
              )}
              <a href="https://share.google/hr1tIkIrfC2EtnmME" target="_blank" rel="noreferrer">
                Visit Orchid on Google
              </a>
            </div>
          </div>
        </div>
      ) : (
        <div className="dine-empty">
          <ReceiptText size={36} />
          <h3>Nothing on your bill just yet.</h3>
          <p>Your dishes will appear here after you place an order.</p>
          <button className="dine-primary" onClick={() => setTab("menu")}>
            Browse the menu
          </button>
        </div>
      )}
    </section>
  );
}
