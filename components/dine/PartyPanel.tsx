import { formatPrice } from "@/lib/shared/money";
import type { JoinRequest } from "@/lib/shared/types";
import { ORDER_STATUS } from "./constants";
import type { Dining } from "./useDining";

const clock = (at: number) => new Date(at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

/** Asks the host about a guest who scanned the same table. */
export function JoinRequests({ dining, requests }: { dining: Dining; requests: JoinRequest[] }) {
  const { act, busy } = dining;
  const answer = (request: JoinRequest, accept: boolean) =>
    void act("joinAnswer", { id: request.id, accept }, accept ? `${request.name} has joined your table.` : `${request.name} was not let in.`);
  if (!requests.length) return null;
  return (
    <div className="dine-joins">
      {requests.map((request) => (
        <div key={request.id} className="dine-alert dine-join" role="status">
          <span>
            <strong>{request.name}</strong>
            {` (mobile ending ${request.phoneEnd}) would like to join your table and its bill.`}
          </span>
          <button disabled={!!busy} onClick={() => answer(request, true)}>
            Let in
          </button>
          <button disabled={!!busy} onClick={() => answer(request, false)}>
            Not now
          </button>
        </div>
      ))}
    </div>
  );
}

/** The whole table under a guest's own orders. The host sees who ordered what. Others see the count and the total. */
export function PartyPanel({ dining }: { dining: Dining }) {
  const { billTip, billTotal, orders, paid, paymentRequested, setTab, setUtility, state, subtotal, table, tax } = dining;
  const party = state?.party;
  if (!state || !party) return null;
  const host = state.session.role === "host";
  const guests = `${party.count} ${party.count === 1 ? "guest" : "guests"}`;
  return (
    <article className="dine-party">
      <div className="dine-order-top">
        <span className="dine-eyebrow">AT YOUR TABLE</span>
        <span className="dine-status">{paid ? "Paid" : paymentRequested ? "Bill requested" : "Open"}</span>
      </div>
      <h3>{`Table ${table} · ${guests}`}</h3>
      {host ? (
        <>
          <p className="dine-small">{party.members.map((member) => (member.role === "host" ? `${member.name} (host)` : member.name)).join(", ")}</p>
          {orders.length > 0 && (
            <div className="dine-party-orders">
              <table>
                <caption className="dine-sr-only">Everything ordered at this table</caption>
                <thead>
                  <tr>
                    {["Guest", "Dish", "Qty", "Time", "Status"].map((label) => (
                      <th key={label} scope="col">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {orders.flatMap((order) =>
                    order.items.map((item) => (
                      <tr key={item.id} className={order.status === "cancelled" ? "cancelled" : ""}>
                        <td>{order.by}</td>
                        <td>
                          {item.name}
                          <small>
                            {item.portion}
                            {item.spice !== "none" && ` · ${item.spice}`}
                          </small>
                        </td>
                        <td>{item.quantity}</td>
                        <td>{clock(order.createdAt)}</td>
                        <td>{ORDER_STATUS[order.status]}</td>
                      </tr>
                    )),
                  )}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <p className="dine-small">{`You are here as ${party.me}. Everyone’s dishes come on one bill for the table.`}</p>
      )}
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
      {billTip > 0 && (
        <div className="dine-bill-row">
          <span>Tip</span>
          <strong>{formatPrice(billTip)}</strong>
        </div>
      )}
      <div className="dine-bill-row">
        <span>{paid ? "Paid in full" : "Still to pay"}</span>
        <strong>{formatPrice(paid ? billTotal : state.balance)}</strong>
      </div>
      <div className="dine-party-actions">
        <button className="dine-outline" onClick={() => setTab("bill")}>
          See the table’s bill
        </button>
        {host && !paid && !paymentRequested && (
          <button className="dine-outline" onClick={() => setUtility("party")}>
            Invite a guest
          </button>
        )}
      </div>
    </article>
  );
}
