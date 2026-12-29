"use client";

import { Check, ChefHat } from "lucide-react";
import type { OrderStatus } from "@/lib/shared/types";
import { PartyPanel } from "./PartyPanel";
import { PreparationCountdown } from "./PreparationCountdown";
import { Shortcuts } from "./Shortcuts";
import { ORDER_STATUS } from "./constants";
import type { Dining } from "./useDining";

const HEADLINES: Record<OrderStatus, string> = {
  submitted: "The team has your order.",
  cooking: "A little kitchen magic.",
  ready: "Almost at your table.",
  served: "Enjoy every bite.",
  cancelled: "Order cancelled.",
};
const STEPS: { status: OrderStatus; label: string }[] = [
  { status: "submitted", label: "Received" },
  { status: "cooking", label: "Cooking" },
  { status: "ready", label: "Ready" },
  { status: "served", label: "Served" },
];

export function MealPanel({ dining }: { dining: Dining }) {
  const { myOrders: orders, setTab, setUtility } = dining;
  return (
    <section className="dine-state-section">
      <div className="dine-section-heading">
        <div>
          <span className="dine-eyebrow">FROM OUR KITCHEN, WITH CARE</span>
          <h2>
            {"Your meal, "}
            <em>in the making.</em>
          </h2>
        </div>
        <button className="dine-outline" onClick={() => setTab("menu")}>
          Add something more
        </button>
      </div>
      {orders.length ? (
        <div className="dine-orders-grid">
          {orders.map((order, index) => (
            <article key={order.id} className="dine-order-card">
              <div className="dine-order-top">
                <span className="dine-eyebrow">
                  {"ORDER "}
                  {index + 1}
                  {" · "}
                  {order.id.slice(-6).toUpperCase()}
                </span>
                <span className={`dine-status dine-status-${order.status}`}>
                  {ORDER_STATUS[order.status]}
                </span>
              </div>
              <h3>
                {HEADLINES[order.status]}
              </h3>
              {order.status !== "cancelled" && (
                <ol className="dine-progress" aria-label="Order progress">
                  {STEPS.map((step, position) => {
                    const reached = STEPS.findIndex((entry) => entry.status === order.status);
                    return (
                      <li key={step.status} className={reached >= position ? "done" : ""}>
                        <span>{reached > position ? <Check size={12} /> : position + 1}</span>
                        <small>{step.label}</small>
                      </li>
                    );
                  })}
                </ol>
              )}
              {order.status === "cooking" && <PreparationCountdown target={order.estimatedReadyAt} />}
              <ul className="dine-order-items">
                {order.items.map((item) => (
                  <li key={item.id}>
                    <span>
                      {item.quantity}
                      {" × "}
                      {item.name}
                      <small>
                        {item.portion} {item.spice !== "none" && `· ${item.spice}`}
                        {item.note && ` · ${item.note}`}
                      </small>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="dine-small">
                Updates refresh every 5 seconds. Preparation time depends on your order.
              </p>
            </article>
          ))}
        </div>
      ) : (
        <div className="dine-empty">
          <ChefHat size={36} strokeWidth={1} />
          <h3>Your next favourite is waiting.</h3>
          <p>Once you order, follow every update right here.</p>
          <button className="dine-primary" onClick={() => setTab("menu")}>
            Explore the menu
          </button>
        </div>
      )}
      <PartyPanel dining={dining} />
      <Shortcuts eyebrow="WHILE YOU WAIT" title="A little more to enjoy." onOpen={setUtility} />
    </section>
  );
}
