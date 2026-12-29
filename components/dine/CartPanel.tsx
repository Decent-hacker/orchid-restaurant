"use client";

import { ChefHat, LoaderCircle, Minus, Plus, ShoppingBag, UtensilsCrossed } from "lucide-react";
import { formatPrice } from "@/lib/shared/money";
import { MAX_QUANTITY } from "./constants";
import type { Dining } from "./useDining";

export function CartPanel({ dining }: { dining: Dining }) {
  const { cart, cartCount, cartTotal, changeQuantity, editLine, menu, orderError, sendOrder, sending } = dining;
  return (
    <>
      <div className="dine-cart-title">
        <ShoppingBag size={20} />
        <h2>Your order</h2>
        <span>{cartCount}</span>
      </div>
      {cart.length ? (
        <>
          <div className="dine-cart-lines">
            {cart.map((line) => (
              <div key={line.key} className="dine-cart-line">
                <div>
                  <button
                    className="dine-cart-edit"
                    disabled={sending}
                    onClick={() => editLine(line)}
                    aria-label={`Edit ${line.name}`}
                  >
                    <strong>{line.name}</strong>
                  </button>
                  <small>
                    {line.portion}
                    {" portion"}
                    {menu.find((item) => item.id === line.menuId)?.spice !== "None" && ` · ${line.spice}`}
                  </small>
                  {line.note && <small>{line.note}</small>}
                  <div className="dine-quantity">
                    <button
                      disabled={sending}
                      onClick={() => changeQuantity(line.key, -1)}
                      aria-label={`Remove one ${line.name}`}
                    >
                      <Minus size={13} />
                    </button>
                    <span>{line.quantity}</span>
                    <button
                      disabled={sending || line.quantity >= MAX_QUANTITY}
                      onClick={() => changeQuantity(line.key, 1)}
                      aria-label={`Add one ${line.name}`}
                    >
                      <Plus size={13} />
                    </button>
                  </div>
                </div>
                <span>{formatPrice(line.price * line.quantity)}</span>
              </div>
            ))}
          </div>
          <div className="dine-cart-total">
            <span>Subtotal</span>
            <strong>{formatPrice(cartTotal)}</strong>
          </div>
          <p className="dine-small">Final prices are checked by the server. No payment is taken now.</p>
          {orderError && (
            <p className="dine-inline-error" role="alert">
              {orderError}
            </p>
          )}
          <button className="dine-primary dine-full" onClick={() => void sendOrder()} disabled={sending}>
            {sending ? <LoaderCircle className="dine-spin" size={17} /> : <ChefHat size={17} />}
            {" Send order to staff"}
          </button>
        </>
      ) : (
        <div className="dine-empty-cart">
          <UtensilsCrossed size={32} strokeWidth={1} />
          <p>A little something delicious?</p>
          <span>Add a dish to begin your meal.</span>
        </div>
      )}
      <div className="dine-table-note">
        <span className="dine-eyebrow">A LITTLE MORE PERSONAL</span>
        <p>
          Good food. Good company.
          <br />
          Your table, at your pace.
        </p>
      </div>
    </>
  );
}
