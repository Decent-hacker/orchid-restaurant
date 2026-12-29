"use client";

import { BellRing, Check, Coffee, ReceiptText, Utensils, UtensilsCrossed } from "lucide-react";
import { ServiceExtras } from "./ServiceExtras";
import { Shortcuts } from "./Shortcuts";
import type { Dining } from "./useDining";

const CARDS = [
          {
            kind: "waiter",
            label: "Call the waiter",
            description: "A question, a recommendation, or a helping hand.",
            icon: BellRing,
          },
          {
            kind: "water",
            label: "Some water, please",
            description: "A refill for the table.",
            icon: Coffee,
          },
          {
            kind: "napkins",
            label: "Extra napkins",
            description: "The little things that make a meal comfortable.",
            icon: UtensilsCrossed,
          },
          {
            kind: "bill",
            label: "The bill, please",
            description: "Let the team know you’re ready to wrap up.",
            icon: ReceiptText,
          },
];
const CUTLERY = {
  kind: "cutlery",
  label: "Extra cutlery",
  description: "Another spoon, fork or serving plate.",
  icon: Utensils,
};

export function ServicePanel({ dining }: { dining: Dining }) {
  const { act, busy, features, setTableOpen, setUtility, state, token } = dining;
  const extras = features.includes("service");
  return (
    <section className="dine-state-section">
      <div className="dine-section-heading">
        <div>
          <span className="dine-eyebrow">HERE WHEN YOU NEED US</span>
          <h2>
            {"A little help, "}
            <em>at your table.</em>
          </h2>
          <p>No waving across the room. Send a request to the floor team.</p>
        </div>
      </div>
      <div className="dine-service-grid">
        {(extras ? [...CARDS, CUTLERY] : CARDS).map((entry) => {
          const open = state?.requests.find((request) => request.kind === entry.kind && request.status === "open");
          const waiting = !!open;
          return (
            <button
              key={entry.kind}
              className="dine-service-card"
              disabled={waiting || busy === "request"}
              onClick={() => {
                if (!token) {
                  setTableOpen(true);
                  return;
                }
                void act(
                  "request",
                  {
                    kind: entry.kind,
                  },
                  "Your request is with the floor team.",
                );
              }}
            >
              <entry.icon size={30} strokeWidth={1} />
              <h3>{entry.label}</h3>
              <p>{entry.description}</p>
              <span>
                {waiting ? (
                  <>
                    <Check size={15} />
                    {open.acknowledgedAt ? " On the way" : " Request sent"}
                  </>
                ) : (
                  "Send a request"
                )}
              </span>
            </button>
          );
        })}
      </div>
      {extras && <ServiceExtras dining={dining} />}
      {!!state?.requests.length && (
        <div className="dine-request-history">
          <h3>Your requests</h3>
          {state.requests.map((request) => (
            <div key={request.id}>
              <span>
                {request.kind === "waiter"
                  ? "Waiter assistance"
                  : request.kind === "other"
                    ? request.note || "Other help"
                    : request.kind.charAt(0).toUpperCase() + request.kind.slice(1)}
              </span>
              <span className="dine-status">
                {request.status === "resolved"
                  ? request.resolvedAt
                    ? `Attended in ${Math.max(0, Math.round((request.resolvedAt - request.createdAt) / 1000))} sec`
                    : "Taken care of"
                  : request.acknowledgedAt
                    ? "On the way"
                    : "Waiting for the team"}
              </span>
            </div>
          ))}
        </div>
      )}
      <Shortcuts eyebrow="SETTLE IN" title="Stay a little longer." onOpen={setUtility} />
    </section>
  );
}
