"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MenuItem, Portion, SpiceLevel } from "@/lib/shared/types";
import { MAX_QUANTITY } from "./constants";
import { KEYS, readStored, store } from "./storage";

export interface CartLine {
  key: string;
  menuId: string;
  name: string;
  price: number;
  quantity: number;
  portion: Portion;
  spice: SpiceLevel;
  note: string;
  addOn: boolean;
}

/** What one serving costs with these choices, or null when the dish no longer offers them. */
export function servingPrice(item: MenuItem, portion: Portion, addOn: boolean) {
  const base = portion === "half" ? item.halfPrice : item.price;
  if (base === null || (addOn && !item.addon)) return null;
  return base + (addOn ? item.addon!.price : 0);
}

const usable = (line: CartLine) =>
  typeof line?.menuId === "string" &&
  Number.isInteger(line.quantity) &&
  line.quantity > 0 &&
  line.quantity <= MAX_QUANTITY;

/** The guest's private draft. It stays on this phone until the order is accepted. */
export function useCart() {
  const [cart, setCart] = useState<CartLine[]>([]);
  const [restored, setRestored] = useState(false);
  // Kept until the server answers, so a retry after a lost reply cannot create a second order.
  const orderKey = useRef("");

  useEffect(() => {
    const saved = readStored<CartLine[]>(KEYS.cart);
    if (Array.isArray(saved)) setCart(saved.filter(usable));
    orderKey.current = readStored<string>(KEYS.order) ?? "";
    setRestored(true);
  }, []);
  useEffect(() => {
    if (restored) store(KEYS.cart, cart);
  }, [cart, restored]);

  const takeOrderKey = useCallback(() => {
    orderKey.current ||= crypto.randomUUID();
    store(KEYS.order, orderKey.current);
    return orderKey.current;
  }, []);
  const forgetOrderKey = useCallback(() => {
    orderKey.current = "";
    store(KEYS.order, null);
  }, []);

  /** Updates draft prices after the menu loads and drops choices that are no longer sold. */
  const reprice = useCallback((menu: MenuItem[]) => {
    const byId = new Map(menu.map((item) => [item.id, item]));
    setCart((current) =>
      current.flatMap((line) => {
        const item = byId.get(line.menuId);
        const price = item?.available ? servingPrice(item, line.portion, line.addOn) : null;
        return price === null ? [] : [{ ...line, price }];
      }),
    );
  }, []);

  /** Adds a line, merging it with an identical one. When editing, it takes the old line's place. */
  const putLine = (line: CartLine, replacing: string | null) => {
    setCart((current) => {
      const kept = current.filter((entry) => entry.key !== replacing || entry.key === line.key);
      const same = kept.find((entry) => entry.key === line.key);
      if (!same) {
        const at = replacing ? current.findIndex((entry) => entry.key === replacing) : kept.length;
        return [...kept.slice(0, at), line, ...kept.slice(at)];
      }
      const quantity = replacing === line.key ? line.quantity : same.quantity + line.quantity;
      return kept.map((entry) =>
        entry.key === line.key ? { ...entry, quantity: Math.min(MAX_QUANTITY, quantity) } : entry,
      );
    });
    forgetOrderKey();
  };
  const changeQuantity = (key: string, by: number) => {
    setCart((current) =>
      current
        .map((line) =>
          line.key === key ? { ...line, quantity: Math.min(MAX_QUANTITY, line.quantity + by) } : line,
        )
        .filter((line) => line.quantity > 0),
    );
    forgetOrderKey();
  };
  const clearCart = useCallback(() => {
    setCart([]);
    forgetOrderKey();
  }, [forgetOrderKey]);

  return { cart, reprice, putLine, changeQuantity, clearCart, takeOrderKey, forgetOrderKey };
}
