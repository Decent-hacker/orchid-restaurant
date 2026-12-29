import { Bell, Check, X } from "lucide-react";
import type { Operations } from "@/lib/shared/operations";
import { elapsed } from "@/lib/shared/time";
import type { StaffSession } from "@/lib/shared/types";
import type { StaffAction } from "./parts";

const ending = (phoneEnd: string | null) => (phoneEnd ? `mobile ending ${phoneEnd}` : "no mobile number");

/** Who sits at a shared table. A host who has left is replaced here. */
export function PartyList({ session, busy, onAction }: { session: StaffSession; busy: string; onAction: StaffAction }) {
  if (!session.party.length) return null;
  return (
    <div className="staff-party">
      <p className="staff-eyebrow">{`${session.party.length} ${session.party.length === 1 ? "GUEST" : "GUESTS"} ON THIS BILL`}</p>
      <ul>
        {session.party.map((guest) => (
          <li key={guest.id}>
            <span>
              <strong>{guest.name}</strong>
              {` · ${guest.role === "host" ? "host · " : ""}${ending(guest.phoneEnd)}`}
            </span>
            {guest.role !== "host" && session.status === "open" && (
              <button
                className="staff-text-button"
                disabled={!!busy}
                onClick={() => void onAction("hostChange", { memberId: guest.id }, `${guest.name} is now the host of table ${session.tableNumber}.`, session.id)}
              >
                Make host
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Guests who scanned a taken table. The host usually answers on their own phone. */
export function JoinRequestsPanel({ operations, now, busy, onAction }: { operations: Operations; now: number; busy: string; onAction: StaffAction }) {
  if (!operations.joins.length) return null;
  return (
    <>
      <div className="staff-section-heading">
        <h2>Waiting to join a table</h2>
        <p>The table’s host is asked too. Say yes only when the guest is sitting there.</p>
      </div>
      <div className="staff-request-grid staff-joins">
        {operations.joins.map((join) => (
          <article key={join.id} className="staff-request">
            <div className="staff-request-bell">
              <Bell size={22} />
            </div>
            <div>
              <p className="staff-eyebrow">{`TABLE ${join.tableNumber}`}</p>
              <h3>{join.name}</h3>
              <p>{`${ending(join.phoneEnd)} · ${elapsed(join.createdAt, now)} ago`}</p>
            </div>
            <button
              className="staff-secondary"
              disabled={!!busy}
              onClick={() => void onAction("joinReview", { id: join.id, accept: false }, `${join.name} was not let in.`, join.id)}
            >
              <X size={16} />
              {" No"}
            </button>
            <button
              className="staff-secondary"
              disabled={!!busy}
              onClick={() => void onAction("joinReview", { id: join.id, accept: true }, `${join.name} has joined table ${join.tableNumber}.`, join.id)}
            >
              <Check size={16} />
              {" Let in"}
            </button>
          </article>
        ))}
      </div>
    </>
  );
}
