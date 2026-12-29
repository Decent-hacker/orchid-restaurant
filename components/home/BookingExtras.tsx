"use client";

import { type FormEvent, useEffect, useState } from "react";
import { bookingApi, errorMessage, guestApi } from "@/lib/client/api";
import type { Booking } from "@/lib/shared/booking";
import { formatPrice } from "@/lib/shared/money";
import { type Feature, OCCASIONS, type Preorder } from "@/lib/shared/operations";
import type { MenuItem, Portion } from "@/lib/shared/types";

export function OccasionFields() {
  return (
    <>
      <label>
        Occasion (optional)
        <select name="occasion">
          <option value="">No special occasion</option>
          {OCCASIONS.map((occasion) => (
            <option key={occasion}>{occasion}</option>
          ))}
        </select>
      </label>
      <label>
        Seating request (optional)
        <input name="seating" maxLength={60} placeholder="We’ll do our best, but can’t promise it" />
      </label>
    </>
  );
}

/** Check-in link and preorder for one booking. Each part shows only while its feature is on. */
export function BookingExtras({ booking, code, features }: { booking: Booking; code: string; features: Feature[] }) {
  if (!["pending", "confirmed"].includes(booking.status)) return null;
  return (
    <>
      {features.includes("arrival") && <ArrivalPass id={booking.id} code={code} />}
      {features.includes("preorders") && <PreorderForm id={booking.id} code={code} />}
    </>
  );
}

function ArrivalPass({ id, code }: { id: string; code: string }) {
  const [pass, setPass] = useState<{ link: string; image: string } | null>(null);
  const [error, setError] = useState("");
  async function show() {
    setError("");
    try {
      const { token } = await bookingApi<{ token: string }>("arrivalLink", { id, key: code });
      const link = `${window.location.origin}/arrive#${token}`;
      const { default: QRCode } = await import("qrcode");
      setPass({ link, image: await QRCode.toDataURL(link, { width: 240, margin: 2, color: { dark: "#4e1521", light: "#ffffff" } }) });
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }
  return (
    <section className="booking-extra">
      <h3>Check in when you arrive</h3>
      {pass ? (
        <>
          <img src={pass.image} width={180} height={180} alt={`Check-in QR code for booking ${id}`} />
          <a href={pass.link}>Open your check-in page</a>
          <small>Safe to share with your party. This link can check you in but cannot change the booking.</small>
        </>
      ) : (
        <button type="button" className="home-outline" onClick={() => void show()}>
          Show my check-in QR
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

interface Choice {
  menuId: string;
  name: string;
  portion: Portion;
  quantity: number;
  price: number;
}
const STATUS = {
  submitted: "Waiting for the team to review.",
  approved: "Accepted by the team. Call us to change it.",
  "handed-off": "With the kitchen team.",
  rejected: "The team could not accept these dishes.",
  cancelled: "Cancelled with the booking.",
};

function PreorderForm({ id, code }: { id: string; code: string }) {
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [preorder, setPreorder] = useState<Preorder | null>(null);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    let current = true;
    Promise.all([
      guestApi<{ items: MenuItem[] }>("", "menu"),
      bookingApi<{ preorder: Preorder | null }>("preorderGet", { id, key: code }),
    ])
      .then(([{ items }, saved]) => {
        if (!current) return;
        setMenu(items.filter((item) => item.available));
        setPreorder(saved.preorder);
        setChoices((saved.preorder?.lines ?? []).map((line) => ({ ...line, price: line.unitPrice })));
      })
      .catch((caught: unknown) => current && setError(errorMessage(caught)));
    return () => {
      current = false;
    };
  }, [open, id, code]);
  if (!open)
    return (
      <button type="button" className="home-outline" onClick={() => setOpen(true)}>
        Choose dishes in advance
      </button>
    );
  const editable = !preorder || preorder.status === "submitted" || preorder.status === "rejected";
  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const [menuId, portion] = String(form.get("dish")).split("|") as [string, Portion];
    const item = menu.find((entry) => entry.id === menuId);
    if (!item) return;
    const quantity = Number(form.get("quantity"));
    setChoices((current) => {
      const same = current.find((choice) => choice.menuId === menuId && choice.portion === portion);
      if (same) return current.map((choice) => (choice === same ? { ...choice, quantity: Math.min(20, choice.quantity + quantity) } : choice));
      return [...current, { menuId, portion, quantity, name: item.name, price: portion === "half" ? item.halfPrice! : item.price }];
    });
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      const items = choices.map(({ menuId, portion, quantity }) => ({ menuId, portion, quantity, spice: "medium", note: "" }));
      setPreorder((await bookingApi<{ preorder: Preorder }>("preorderSave", { id, key: code, items })).preorder);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="booking-extra">
      <h3>Dishes in advance</h3>
      {preorder && (
        <p role="status">
          {STATUS[preorder.status]}
          {preorder.staffNote && ` ${preorder.staffNote}`}
        </p>
      )}
      {editable && (
        <form onSubmit={add}>
          <label>
            Dish
            <select name="dish" required>
              {[...new Set(menu.map((item) => item.section))].map((section) => (
                <optgroup key={section} label={section}>
                  {menu
                    .filter((item) => item.section === section)
                    .flatMap((item) => [
                      <option key={item.id} value={`${item.id}|full`}>{`${item.name} · ${formatPrice(item.price)}`}</option>,
                      item.halfPrice !== null && (
                        <option key={`${item.id}-half`} value={`${item.id}|half`}>{`${item.name}, half · ${formatPrice(item.halfPrice)}`}</option>
                      ),
                    ])}
                </optgroup>
              ))}
            </select>
          </label>
          <label>
            Quantity
            <input type="number" name="quantity" min={1} max={20} defaultValue={1} required />
          </label>
          <button className="home-outline" disabled={!menu.length || choices.length >= 40}>
            Add dish
          </button>
        </form>
      )}
      {choices.map((choice) => (
        <p key={`${choice.menuId}|${choice.portion}`} className="booking-extra-line">
          <span>{`${choice.quantity} × ${choice.name}${choice.portion === "half" ? ", half" : ""} · ${formatPrice(choice.price * choice.quantity)}`}</span>
          {editable && (
            <button type="button" aria-label={`Remove ${choice.name}`} onClick={() => setChoices((current) => current.filter((entry) => entry !== choice))}>
              Remove
            </button>
          )}
        </p>
      ))}
      <small>Nothing is charged and nothing is cooked until you are at the table. Prices are references. Tell the team about allergies.</small>
      {editable && (
        <button type="button" className="home-solid" disabled={busy || !choices.length} onClick={() => void save()}>
          {preorder ? "Send changes for review" : "Send for review"}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
