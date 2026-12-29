"use client";

import { Coffee, Leaf, Plus, Search, UtensilsCrossed, X } from "lucide-react";
import Image from "next/image";
import { formatPrice } from "@/lib/shared/money";
import type { MenuItem } from "@/lib/shared/types";
import { CartPanel } from "./CartPanel";
import { ALL_SECTIONS } from "./constants";
import type { Dining } from "./useDining";

/** Only pictures that are not photos say so on the menu. The dish window names the source of every picture. */
const drawing = (item: MenuItem) => item.imageLabel?.includes("illustration") ?? false;

export function MenuPanel({ dining }: { dining: Dining }) {
  const {
    categories,
    category,
    clearFilters,
    loadMenu,
    menu,
    menuError,
    menuLoading,
    openDish,
    results,
    search,
    section,
    sections,
    setCategory,
    setSearch,
    setSection,
    setVegOnly,
    showMore,
    vegOnly,
    visibleCount,
  } = dining;
  return (
    <div className="dine-layout">
      <section className="dine-menu-section">
        <div className="dine-menu-top">
          <h2>
            {"Something "}
            <em>delicious.</em>
          </h2>
          <label className="dine-search">
            <Search size={18} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Find your favourite dish"
              aria-label="Search dishes"
            />
            {search && (
              <button aria-label="Clear search" onClick={() => setSearch("")}>
                <X size={15} />
              </button>
            )}
          </label>
        </div>
        <div className="dine-category-row">
          <div className="dine-categories" aria-label="Menu categories">
            {categories.map((name) => (
              <button
                key={name}
                aria-pressed={category === name}
                className={category === name ? "active" : ""}
                onClick={() => {
                  setCategory(name);
                  setSection(ALL_SECTIONS);
                }}
              >
                {name}
              </button>
            ))}
          </div>
          <label className="dine-veg-toggle">
            <input type="checkbox" checked={vegOnly} onChange={(event) => setVegOnly(event.target.checked)} />
            <Leaf size={15} />
            Veg only
          </label>
        </div>
        <div className="dine-section-filter">
          <label>
            Menu section
            <select value={section} onChange={(event) => setSection(event.target.value)}>
              {sections.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <span role="status">
            {results.length}
            {" of "}
            {menu.length}
            {" dishes"}
          </span>
        </div>
        <p className="dine-menu-disclaimer">
          {"Prices come from "}
          <a href="https://share.google/FisvKqRTol6DHQ5Rx" target="_blank" rel="noreferrer">
            photographed menus
          </a>
          {
            " where matched, with Swiggy delivery prices for the remaining items. Confirm current prices and allergies with staff."
          }
        </p>
        {menuLoading ? (
          <div className="dine-dish-grid" aria-label="Loading menu">
            {[0, 1, 2, 3].map((entry) => (
              <div key={entry} className="dine-skeleton">
                <div />
                <span />
                <span />
              </div>
            ))}
          </div>
        ) : menuError ? (
          <div className="dine-empty">
            <Coffee size={32} />
            <h3>The menu needs a moment.</h3>
            <p>{menuError}</p>
            <button className="dine-outline" onClick={() => void loadMenu()}>
              Reload menu
            </button>
          </div>
        ) : results.length ? (
          <>
            <div className="dine-dish-grid">
              {results.slice(0, visibleCount).map((item) => (
                <article key={item.id} className="dine-dish-card">
                  <button
                    className="dine-dish-image"
                    onClick={() => openDish(item)}
                    aria-label={`View ${item.name}`}
                  >
                    {item.image ? (
                      <>
                        <Image
                          src={item.image}
                          alt={drawing(item) ? `${item.name} · ${item.imageLabel}` : item.name}
                          width={300}
                          height={300}
                          style={{ color: "inherit" }}
                          unoptimized
                          loading="lazy"
                        />
                        {drawing(item) && <span className="dine-food-photo-label">{item.imageLabel}</span>}
                      </>
                    ) : (
                      <span className="dine-photo-placeholder">
                        <UtensilsCrossed size={32} />
                        <span>Photo not listed</span>
                      </span>
                    )}
                    <span
                      className={`dine-food-mark ${item.veg ? "veg" : "nonveg"}`}
                      aria-label={item.veg ? "Vegetarian" : "Non-vegetarian"}
                    >
                      <i />
                    </span>
                  </button>
                  <div className="dine-dish-copy">
                    <span className="dine-eyebrow">{item.section}</span>
                    <button className="dine-dish-name" onClick={() => openDish(item)}>
                      {item.name}
                    </button>
                    <p>{item.description}</p>
                    <div className="dine-dish-bottom">
                      <strong>{formatPrice(item.price)}</strong>
                      <button
                        className="dine-add-button"
                        disabled={!item.available}
                        onClick={() => openDish(item)}
                        aria-label={item.available ? `Customize and add ${item.name}` : `${item.name} is sold out`}
                      >
                        {item.available ? (
                          <>
                            <Plus size={16} />
                            {" Add"}
                          </>
                        ) : (
                          "Sold out"
                        )}
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
            {results.length > visibleCount && (
              <div className="dine-menu-more">
                <button
                  className="dine-outline"
                  onClick={showMore}
                >
                  Show more dishes
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="dine-empty">
            <Search size={32} />
            <h3>No dishes found.</h3>
            <p>Try another search or browse all dishes.</p>
            <button
              className="dine-outline"
              onClick={clearFilters}
            >
              Show all dishes
            </button>
          </div>
        )}
      </section>
      <aside className="dine-cart">
        <CartPanel dining={dining} />
      </aside>
    </div>
  );
}
