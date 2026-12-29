"use client";

import { type FormEvent, useEffect, useState } from "react";
import { errorMessage, staffApi } from "@/lib/client/api";
import type { MenuItem } from "@/lib/shared/types";

export function MenuEditor() {
  const [items, setItems] = useState<MenuItem[]>([]);
  const [dishId, setDishId] = useState("");
  const [price, setPrice] = useState("");
  const [halfPrice, setHalfPrice] = useState("");
  const [available, setAvailable] = useState(true);
  const [addonId, setAddonId] = useState("");
  const [addonPrice, setAddonPrice] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  function selectDish(item: MenuItem) {
    setDishId(item.id);
    setPrice(String(item.price));
    setHalfPrice(item.halfPrice === null ? "" : String(item.halfPrice));
    setAvailable(item.available);
    setAddonId(item.addon?.menuId ?? "");
    setAddonPrice(item.addon ? String(item.addon.price) : "");
    setNotice("");
  }
  useEffect(() => {
    let active = true;
    staffApi<{ items: MenuItem[] }>("menuSettings")
      .then(({ items: loaded }) => {
        if (!active) return;
        setItems(loaded);
        if (loaded[0]) selectDish(loaded[0]);
      })
      .catch((caught: unknown) => {
        if (active) setError(errorMessage(caught));
      });
    return () => {
      active = false;
    };
  }, []);
  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const { items: saved } = await staffApi<{ items: MenuItem[] }>("menuUpdate", {
        menuId: dishId,
        price: Number(price),
        halfPrice: halfPrice === "" ? null : Number(halfPrice),
        available,
        addon: addonId ? { menuId: addonId, price: Number(addonPrice) } : null,
      });
      setItems(saved);
      setNotice(
        "Menu settings saved. New orders use these server-verified prices; previous order prices stay unchanged.",
      );
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }
  const selected = items.find((item) => item.id === dishId);
  return (
    <section className="staff-menu-editor">
      <h2>Menu &amp; meal pairings</h2>
      <p>
        Imported Swiggy dishes include separately named half/full servings. Set availability, listed serving
        prices and an optional add-on for each dish. Confirm all prices and offers with the restaurant before
        operational use.
      </p>
      {error && (
        <p className="staff-alert" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="staff-success" role="status">
          {notice}
        </p>
      )}
      {items.length ? (
        <form onSubmit={(event) => void save(event)}>
          <label>
            Dish
            <select
              value={dishId}
              onChange={(event) => {
                const chosen = items.find((item) => item.id === event.target.value);
                if (chosen) selectDish(chosen);
              }}
            >
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          {selected?.source && (
            <a href={selected.source.url} target="_blank" rel="noreferrer">
              {selected.source.label}
            </a>
          )}
          <label className="staff-check">
            <input
              type="checkbox"
              checked={available}
              onChange={(event) => setAvailable(event.target.checked)}
            />
            {" Available for new orders"}
          </label>
          <label>
            Listed serving price (₹)
            <input
              type="number"
              min="1"
              max="50000"
              step="0.01"
              required
              value={price}
              onChange={(event) => setPrice(event.target.value)}
            />
          </label>
          <label>
            Half portion price (₹), leave blank to disable
            <input
              type="number"
              min="1"
              max="50000"
              step="0.01"
              value={halfPrice}
              onChange={(event) => setHalfPrice(event.target.value)}
            />
          </label>
          <label>
            Optional meal add-on
            <select value={addonId} onChange={(event) => setAddonId(event.target.value)}>
              <option value="">No add-on</option>
              {items
                .filter((item) => item.id !== dishId && item.available)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
            </select>
          </label>
          {addonId && (
            <label>
              Add-on price per serving (₹)
              <input
                type="number"
                min="1"
                max="50000"
                step="0.01"
                required
                value={addonPrice}
                onChange={(event) => setAddonPrice(event.target.value)}
              />
            </label>
          )}
          <button className="staff-primary" disabled={saving}>
            {saving ? "Saving…" : "Save menu settings"}
          </button>
          <p>
            Allergen labels remain unverified until the restaurant supplies its recipes and
            cross-contamination guidance.
          </p>
        </form>
      ) : (
        <p>Loading menu settings…</p>
      )}
    </section>
  );
}
