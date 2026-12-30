"use client";

import { Check, Clock3, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { formatPrice } from "@/lib/shared/money";
import { elapsed } from "@/lib/shared/time";
import type { OrderStatus, StaffOrder } from "@/lib/shared/types";
import type { StaffAction } from "./parts";

const NEXT: Partial<Record<OrderStatus, { status: OrderStatus; label: string }>> = {
  submitted: { status: "cooking", label: "Send to kitchen" },
  cooking: { status: "ready", label: "Mark all stations ready" },
  ready: { status: "served", label: "Mark served" },
};

export function OrderCard({
  order,
  now,
  busy,
  onAction,
  kitchenOnly = false,
}: {
  order: StaffOrder;
  now: number;
  busy: string;
  onAction: StaffAction;
  /** Seen with a kitchen key, which gets no prices and cannot mark an order served. */
  kitchenOnly?: boolean;
}) {
  const [eta, setEta] = useState("");
  const next = kitchenOnly && order.status === "ready" ? undefined : NEXT[order.status];
  return (
    <article className="staff-order">
      <div className="staff-order-header">
        <div>
          <p className="staff-eyebrow">
            {"TABLE "}
            {order.tableNumber}
            {order.guestName && ` · ${order.guestName}`}
          </p>
          <h3>
            {"Order "}
            {order.id.slice(-6).toUpperCase()}
          </h3>
        </div>
        <span className={`staff-status ${order.status}`}>
          {order.status === "submitted" ? "New order" : order.status}
        </span>
      </div>
      <p className="staff-order-time">
        <Clock3 size={14} /> {elapsed(order.updatedAt, now)}
        {" in this stage"}
        {order.guestName && ` · placed at ${new Date(order.createdAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`}
      </p>
      <ul className="staff-order-items">
        {order.items.map((item) => (
          <li key={item.id}>
            <span className="staff-quantity">{item.quantity}×</span>
            <div>
              <strong>{item.name}</strong>
              <p>
                {item.portion}
                {item.spice !== "none" && ` · ${item.spice}`}
                {" · "}
                {item.station}
              </p>
              {item.note && (
                <p className="staff-item-note">
                  {"Guest note: "}
                  {item.note}
                </p>
              )}
            </div>
            {!kitchenOnly && <span>{formatPrice(item.total)}</span>}
          </li>
        ))}
      </ul>
      {!kitchenOnly && (
        <div className="staff-order-total">
          <span>Total</span>
          <strong>{formatPrice(order.total)}</strong>
        </div>
      )}
      {order.status === "submitted" && (
        <label className="staff-eta-field">
          Estimated preparation (minutes, optional)
          <input
            type="number"
            min="1"
            max="180"
            value={eta}
            onChange={(event) => setEta(event.target.value)}
            placeholder="Set a kitchen estimate"
          />
        </label>
      )}
      {order.status === "cooking" && (
        <div className="staff-station-progress">
          {Object.entries(order.stationStates).map(([station, state]) => (
            <button
              key={station}
              className="staff-secondary"
              disabled={!!busy || state === "ready"}
              onClick={() =>
                void onAction(
                  "stationReady",
                  {
                    orderId: order.id,
                    station,
                  },
                  `${station} ready.`,
                  order.id,
                )
              }
            >
              {station}
              {": "}
              {state === "ready" ? "Ready" : "Mark station ready"}
            </button>
          ))}
        </div>
      )}
      {next && (
        <div className="staff-card-actions">
          <button
            className="staff-primary"
            disabled={!!busy}
            onClick={() =>
              void onAction(
                "orderStatus",
                {
                  orderId: order.id,
                  status: next.status,
                  ...(next.status === "cooking" && eta && { etaMinutes: Number(eta) }),
                },
                `Order ${order.id.slice(-6).toUpperCase()} updated.`,
                order.id,
              )
            }
          >
            {busy === order.id ? <LoaderCircle className="staff-spin" size={16} /> : <Check size={16} />}
            {next.label}
          </button>
          {order.status === "submitted" && (
            <button
              className="staff-text-button"
              disabled={!!busy}
              onClick={() => {
                if (
                  window.confirm(
                    "Cancel this order? The guest will see the cancellation and the bill will be updated.",
                  )
                ) {
                  void onAction(
                    "orderStatus",
                    {
                      orderId: order.id,
                      status: "cancelled",
                    },
                    "Order cancelled.",
                    order.id,
                  );
                }
              }}
            >
              Cancel order
            </button>
          )}
        </div>
      )}
    </article>
  );
}
