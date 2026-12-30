"use client";

import { BellRing, Check, ChefHat, ChevronDown, type LucideIcon, ReceiptText, ShoppingBag, UtensilsCrossed, X } from "lucide-react";
import Link from "next/link";
import { formatPrice } from "@/lib/shared/money";
import { wording } from "@/lib/shared/wording";
import { BillPanel } from "./BillPanel";
import { CartPanel } from "./CartPanel";
import { DishDialog } from "./DishDialog";
import { MealPanel } from "./MealPanel";
import { MenuPanel } from "./MenuPanel";
import { Modal } from "./Modal";
import { JoinRequests } from "./PartyPanel";
import { ServicePanel } from "./ServicePanel";
import { TableDialog } from "./TableDialog";
import { UtilityDialog } from "./UtilityDialog";
import type { Tab } from "./constants";
import { useDining } from "./useDining";

const TABS: { id: Tab; label: string; icon: LucideIcon }[] = [
  { id: "menu", label: "The menu", icon: UtensilsCrossed },
  { id: "orders", label: "Your meal", icon: ChefHat },
  { id: "service", label: "At your service", icon: BellRing },
  { id: "bill", label: "Your bill", icon: ReceiptText },
];

export function DineExperience({ approved }: { approved: boolean }) {
  const words = wording(approved);
  const dining = useDining(words);
  const {
    cartCount,
    cartOpen,
    cartTotal,
    dish,
    error,
    myOrders,
    refresh,
    seatCheck,
    setCartOpen,
    setError,
    setTab,
    setTableChoice,
    setTableOpen,
    setToast,
    sharedTable,
    state,
    tab,
    table,
    tableOpen,
    toast,
    token,
    utility,
  } = dining;
  return (
    <div className="dine-app">
      {words.dineBanner && <div className="dine-demo-banner">{words.dineBanner}</div>}
      <header className="dine-header">
        <Link prefetch={false} href="/" className="dine-wordmark">
          orchid<span>RESTAURANT</span>
        </Link>
        <Link prefetch={false} href="/" className="dine-back-home">
          Back to the restaurant
        </Link>
        <button
          onClick={() => {
            setTableChoice(table);
            setTableOpen(true);
          }}
          className="dine-table-button"
        >
          <UtensilsCrossed size={15} />
          {token ? `Table ${table}` : sharedTable && seatCheck.waiting ? `Table ${seatCheck.waiting.table} · waiting` : "Choose your table"}
          <ChevronDown size={15} />
        </button>
      </header>
      <main id="main" className="dine-main">
        <section className="dine-welcome">
          <div>
            <span className="dine-eyebrow">PULL UP A CHAIR</span>
            <h1>
              {"Make yourself "}
              <em>at home.</em>
            </h1>
            <p>A familiar favourite or something new. Let’s make it a lovely meal.</p>
          </div>
          <div className="dine-welcome-stamp">
            <UtensilsCrossed size={25} strokeWidth={1} />
            <span>
              MADE FOR
              <br />
              GOOD COMPANY
            </span>
          </div>
        </section>
        <nav className="dine-tabs" aria-label="Your dining experience">
          {TABS.map((entry) => (
            <button
              key={entry.id}
              className={tab === entry.id ? "active" : ""}
              aria-current={tab === entry.id ? "page" : undefined}
              onClick={() => setTab(entry.id)}
            >
              <entry.icon size={17} />
              {entry.label}
              {entry.id === "orders" && myOrders.length > 0 && (
                <span className="dine-count">{myOrders.length}</span>
              )}
            </button>
          ))}
        </nav>
        {error && (
          <div className="dine-alert" role="alert">
            <span>{error}</span>
            <button onClick={() => void refresh()}>Try again</button>
            <button aria-label="Dismiss error" onClick={() => setError("")}>
              <X size={16} />
            </button>
          </div>
        )}
        {state?.party && <JoinRequests dining={dining} requests={state.party.waiting} />}
        {tab === "menu" && <MenuPanel dining={dining} />}
        {tab === "orders" && <MealPanel dining={dining} />}
        {tab === "service" && <ServicePanel dining={dining} />}
        {tab === "bill" && <BillPanel dining={dining} />}
      </main>
      <footer className="dine-footer">
        <Link prefetch={false} href="/">
          Orchid Restaurant · Bihar Sharif
        </Link>
        <span>Good food is better together.</span>
        <Link prefetch={false} href="/staff">
          Staff workspace
        </Link>
      </footer>
      {cartCount > 0 && tab === "menu" && (
        <button className="dine-mobile-cart" onClick={() => setCartOpen(true)}>
          <span>
            <ShoppingBag size={18} /> {cartCount} {cartCount === 1 ? "item" : "items"}
          </span>
          <span>
            {"View your order · "}
            {formatPrice(cartTotal)}
          </span>
        </button>
      )}
      {toast && (
        <div className="dine-toast" role="status">
          <Check size={18} />
          {toast}
          <button onClick={() => setToast("")} aria-label="Dismiss notification">
            <X size={15} />
          </button>
        </div>
      )}
      {dish && <DishDialog dining={dining} />}
      {tableOpen && <TableDialog dining={dining} />}
      {cartOpen && (
        <Modal title="A lovely meal ahead." onClose={() => setCartOpen(false)}>
          <CartPanel dining={dining} />
        </Modal>
      )}
      {utility && <UtilityDialog dining={dining} />}
    </div>
  );
}
