"use client";

import { Flame, Leaf, Minus, Plus } from "lucide-react";
import Image from "next/image";
import { formatPrice } from "@/lib/shared/money";
import type { Portion, SpiceLevel } from "@/lib/shared/types";
import { MAX_QUANTITY } from "./constants";
import { Modal } from "./Modal";
import { servingPrice } from "./useCart";
import type { Dining } from "./useDining";

const SPICE_LEVELS: SpiceLevel[] = ["mild", "medium", "hot"];

export function DishDialog({ dining }: { dining: Dining }) {
  const {
    addToCart,
    dish,
    dishPrice,
    editing,
    menu,
    note,
    portion,
    quantity,
    sending,
    setDish,
    setNote,
    setPortion,
    setQuantity,
    setSpice,
    setWithAddOn,
    spice,
    withAddOn,
  } = dining;
  if (!dish) return null;
  const portions: Portion[] = dish.halfPrice === null ? ["full"] : ["full", "half"];
  return (
    <Modal title={dish.name} onClose={() => setDish(null)}>
      {dish.image && (
        <>
          <Image
            className="dine-modal-food"
            src={dish.image}
            alt={`${dish.name} · ${dish.imageLabel}`}
            width={600}
            height={450}
            style={{ color: "inherit" }}
            unoptimized
          />
          <p className="dine-small">
            {dish.imageSourceUrl ? (
              <a href={dish.imageSourceUrl} target="_blank" rel="noreferrer">
                {dish.imageLabel}
              </a>
            ) : (
              dish.imageLabel
            )}
          </p>
        </>
      )}
      <p>{dish.description}</p>
      {dish.dietaryNote && (
        <p className="dine-inline-error" role="note">
          {dish.dietaryNote}
        </p>
      )}
      <div className="dine-allergens">
        <Leaf size={17} />
        <span>
          {dish.veg ? "Vegetarian" : "Non-vegetarian"}
          {" · "}
          <strong>Allergens:</strong> {dish.allergens.length ? dish.allergens.join(", ") : "Not confirmed"}
        </span>
      </div>
      <p className="dine-small">
        Allergen information has not been supplied by the restaurant. Speak to staff about allergies before
        ordering.
      </p>
      <fieldset className="dine-choice">
        <legend>Your portion</legend>
        {portions.map((entry) => (
          <label key={entry} className={portion === entry ? "selected" : ""}>
            <input
              type="radio"
              name="portion"
              value={entry}
              checked={portion === entry}
              onChange={() => setPortion(entry)}
            />
            {entry === "full" ? (dish.source ? "As listed" : "Full portion") : "Half portion"}
            <span>{formatPrice(servingPrice(dish, entry, false) ?? dish.price)}</span>
          </label>
        ))}
      </fieldset>
      {dish.spice !== "None" && (
        <fieldset className="dine-choice dine-spice">
          <legend>A little heat?</legend>
          {SPICE_LEVELS.map((entry) => (
            <label key={entry} className={spice === entry ? "selected" : ""}>
              <input type="radio" name="spice" checked={spice === entry} onChange={() => setSpice(entry)} />
              <Flame size={15} />
              {entry}
            </label>
          ))}
        </fieldset>
      )}
      <label className="dine-field">
        {"Make it yours "}
        <span>Optional, up to 200 characters</span>
        <textarea
          maxLength={200}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="Any preparation requests?"
        />
      </label>
      <p className="dine-small">Preparation requests are subject to kitchen confirmation.</p>
      {dish.source && (
        <p className="dine-small">
          <a href={dish.source.url} target="_blank" rel="noreferrer">
            {dish.source.label}
          </a>
        </p>
      )}
      {dish.addon && (
        <label className="dine-addon">
          <input
            type="checkbox"
            checked={withAddOn}
            onChange={(event) => setWithAddOn(event.target.checked)}
          />
          <span>
            {"Add "}
            {menu.find((item) => item.id === dish.addon?.menuId)?.name ?? "meal pairing"}
            {" · "}
            {formatPrice(dish.addon.price)}
            {" per serving"}
            <small>Staff-configured meal pairing</small>
          </span>
        </label>
      )}
      <div className="dine-modal-action">
        <div className="dine-quantity">
          <button
            disabled={quantity <= 1}
            onClick={() => setQuantity((current) => current - 1)}
            aria-label="Decrease quantity"
          >
            <Minus size={17} />
          </button>
          <span>{quantity}</span>
          <button
            disabled={quantity >= MAX_QUANTITY}
            onClick={() => setQuantity((current) => current + 1)}
            aria-label="Increase quantity"
          >
            <Plus size={17} />
          </button>
        </div>
        <button className="dine-primary" disabled={sending || !dish.available} onClick={addToCart}>
          {dish.available
            ? `${editing ? "Update your order · " : "Add to your order · "}${formatPrice(dishPrice * quantity)}`
            : "Sold out"}
        </button>
      </div>
    </Modal>
  );
}
