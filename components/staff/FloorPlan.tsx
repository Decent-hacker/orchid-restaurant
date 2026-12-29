"use client";

import { ChefHat, ExternalLink } from "lucide-react";
import { useState } from "react";
import { tableLink, TABLES } from "@/lib/shared/tables";
import type { StaffState } from "@/lib/shared/types";
import { BillCard } from "./BillCard";
import { OrderCard } from "./OrderCard";
import { EmptyState, type StaffAction } from "./parts";

/** The dining room at a glance, with the chosen table's orders and bills underneath. */
export function FloorPlan({
  data,
  now,
  busy,
  onAction,
}: {
  data: StaffState;
  now: number;
  busy: string;
  onAction: StaffAction;
}) {
  const [selectedTable, setSelectedTable] = useState<number | null>(null);
  const openSessions = data.sessions.filter((session) => session.status === "open" && !session.guestsLeft);
  const activeOrders = data.orders.filter((order) => order.status !== "cancelled");

  const describe = (table: number) => {
    const sessions = openSessions.filter((session) => session.tableNumber === table);
    const orders = activeOrders.filter((order) => sessions.some((session) => session.id === order.sessionId));
    const has = (status: string) => orders.some((order) => order.status === status);
    const attention = [...data.requests, ...(data.operations?.joins ?? [])].some((request) => request.tableNumber === table);
    let label = "Available";
    if (attention) label = "Needs attention";
    else if (has("ready")) label = "Ready to serve";
    else if (has("cooking")) label = "In the kitchen";
    else if (has("submitted")) label = "New order";
    else if (sessions.some((session) => session.paymentRequested)) label = "Payment requested";
    else if (sessions.length) label = "Dining";
    const guests = sessions.reduce((sum, session) => sum + session.party.length, 0);
    return { label, guests, bills: sessions.length, tone: attention ? "attention" : sessions.length ? "occupied" : "" };
  };
  const tableSessions = openSessions.filter((session) => session.tableNumber === selectedTable);

  return (
    <>
      <div className="staff-section-heading">
        <h2>The dining room</h2>
        <p>Select a table for orders and guest details.</p>
      </div>
      <div className="staff-floor">
        <div className="staff-floor-kitchen">
          <ChefHat size={16} />
          {" KITCHEN & SERVICE"}
        </div>
        <div className="staff-tables">
          {TABLES.map((table) => {
            const { label, bills, guests, tone } = describe(table);
            return (
              <button
                key={table}
                className={`staff-table ${tone} ${selectedTable === table ? "selected" : ""}`}
                onClick={() => setSelectedTable(table)}
                aria-pressed={selectedTable === table}
              >
                <span className="staff-table-number">T{table}</span>
                <span>{label}</span>
                <span className="staff-table-meta">
                  {guests ? `${guests} guest${guests === 1 ? "" : "s"}` : bills ? `${bills} bill${bills === 1 ? "" : "s"}` : "View table"}
                </span>
              </button>
            );
          })}
        </div>
        <div className="staff-floor-legend">
          <span>
            <i />
            {" Available"}
          </span>
          <span>
            <i />
            {" Dining"}
          </span>
          <span>
            <i />
            {" Needs attention"}
          </span>
        </div>
      </div>
      {selectedTable !== null && (
        <section className="staff-table-details">
          <div className="staff-section-heading">
            <h2>
              {"Table "}
              {selectedTable}
            </h2>
            <a href={tableLink(selectedTable, data.tableCodes[selectedTable] ?? "", data.operations?.phoneCheck != null)} target="_blank" rel="noreferrer">
              {"Open guest menu "}
              <ExternalLink size={15} />
            </a>
          </div>
          {tableSessions.length === 0 ? (
            <EmptyState
              title="This table is available"
              description="A new guest session will appear when a diner opens the table menu."
            />
          ) : (
            <>
              {activeOrders
                .filter((order) => tableSessions.some((session) => session.id === order.sessionId))
                .map((order) => (
                  <OrderCard key={order.id} order={order} now={now} busy={busy} onAction={onAction} />
                ))}
              {tableSessions.map((session) => (
                <BillCard key={session.id} session={session} data={data} busy={busy} onAction={onAction} />
              ))}
            </>
          )}
        </section>
      )}
    </>
  );
}
