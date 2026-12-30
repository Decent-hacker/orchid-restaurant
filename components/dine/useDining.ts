"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, apiFetch, errorMessage, guestApi } from "@/lib/client/api";
import type { Feature } from "@/lib/shared/operations";
import type { Game, GuestState, MenuItem, Portion, SpiceLevel } from "@/lib/shared/types";
import type { Wording } from "@/lib/shared/wording";
import { ALL_DISHES, ALL_SECTIONS, PAGE_SIZE, type Tab, type Utility } from "./constants";
import { loadRazorpay } from "./razorpay";
import { fromDesk, KEYS, keepTableCode, keptTableCode, readStored, readText, store, storeText, type TableCode, takeTableCode } from "./storage";
import { type CartLine, servingPrice, useCart } from "./useCart";
import { useSeatCheck, type WaitingSeat } from "./useSeatCheck";
import { useTableGame } from "./useTableGame";

const isTable = (value: number) => Number.isInteger(value) && value >= 1 && value <= 12;

/** All state behind the table dining page. */
export function useDining(words: Wording) {
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [menuLoading, setMenuLoading] = useState(true);
  const [menuError, setMenuError] = useState("");
  const [features, setFeatures] = useState<Feature[]>([]);
  const [token, setToken] = useState("");
  const [state, setState] = useState<GuestState | null>(null);
  const [table, setTable] = useState(5);
  const [tableChoice, setTableChoice] = useState(5);
  const [tableOpen, setTableOpen] = useState(false);
  const [joining, setJoining] = useState(false);
  const [inviteCode, setInviteCode] = useState("");
  const [knownCode, setKnownCode] = useState<TableCode | null>(null);
  const [tableCode, setTableCode] = useState("");
  /** The server asked for a checked number, for example because the menu with the switches has not loaded. */
  const [phoneAsked, setPhoneAsked] = useState(false);
  const [tab, setTab] = useState<Tab>("menu");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState(ALL_DISHES);
  const [section, setSection] = useState(ALL_SECTIONS);
  const [vegOnly, setVegOnly] = useState(false);
  const [paging, setPaging] = useState({ key: "", count: PAGE_SIZE });
  const [dish, setDish] = useState<MenuItem | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [portion, setPortion] = useState<Portion>("full");
  const [spice, setSpice] = useState<SpiceLevel>("medium");
  const [note, setNote] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [withAddOn, setWithAddOn] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [orderFailed, setOrderFailed] = useState(false);
  const [busy, setBusy] = useState("");
  const [actionError, setActionError] = useState("");
  /** Why the last refresh failed. It goes away by itself once the connection is back. */
  const [refreshError, setRefreshError] = useState("");
  const error = actionError || refreshError;
  const setError = useCallback((message: string) => {
    setActionError(message);
    if (!message) setRefreshError("");
  }, []);
  const [toast, setToast] = useState("");
  const [tip, setTip] = useState("0");
  const [split, setSplit] = useState("1");
  const [paying, setPaying] = useState(false);
  const [challengeToken, setChallengeToken] = useState("");
  const [challengeRound, setChallengeRound] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const [receiptEmail, setReceiptEmail] = useState("");
  const [emailSent, setEmailSent] = useState(false);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [utility, setUtility] = useState<Utility | null>(null);

  const { cart, reprice, putLine, changeQuantity, clearCart, takeOrderKey, forgetOrderKey } = useCart();
  const games = useTableGame(token, utility === "games");
  const { resetGames, setGame } = games;
  const submitting = useRef(false);

  // Replies can arrive out of order. Only the newest request may update the page.
  const stateRequest = useRef(0);
  const discardStateRequests = useCallback(() => {
    stateRequest.current++;
  }, []);

  const loadMenu = useCallback(async () => {
    setMenuLoading(true);
    setMenuError("");
    try {
      const response = await apiFetch("/api/restaurant?action=menu");
      if (!response.ok) throw Error("Could not load the menu. Please try again.");
      const { items, features: switchedOn } = (await response.json()) as { items: MenuItem[]; features: Feature[] };
      setMenu(items);
      setFeatures(switchedOn);
      reprice(items);
    } catch (caught) {
      setMenuError(errorMessage(caught));
    } finally {
      setMenuLoading(false);
    }
  }, [reprice]);
  useEffect(() => {
    void loadMenu();
  }, [loadMenu]);

  const rememberCode = useCallback((value: TableCode | null) => {
    keepTableCode(value);
    setKnownCode(value);
  }, []);
  /** Prepares the page for the table in the address: seated already, or ready to take a seat. */
  const openLinkedTable = useCallback(() => {
    const linkedTable = Number(new URLSearchParams(window.location.search).get("table"));
    const scanned = isTable(linkedTable) ? takeTableCode(linkedTable) : null;
    if (scanned) rememberCode(scanned);
    else setKnownCode(keptTableCode());
    const seat = readStored<{ token?: string; table: number }>(KEYS.guest);
    if (seat?.token) {
      setToken(seat.token);
      setTable(seat.table);
      setTableChoice(isTable(linkedTable) ? linkedTable : seat.table);
      if (isTable(linkedTable) && linkedTable !== seat.table) setTableOpen(true);
      return;
    }
    if (isTable(linkedTable)) {
      setTable(linkedTable);
      setTableChoice(linkedTable);
    }
    setTableOpen(true);
  }, [rememberCode]);
  useEffect(() => {
    const linkedCategory = new URLSearchParams(window.location.search).get("category");
    if (linkedCategory) setCategory(linkedCategory);
    openLinkedTable();
    // Scanning the same table again in this tab changes only the part after the #, which loads no new page.
    const onScan = () => {
      if (/^#[A-Za-z0-9]{8}$/.test(window.location.hash)) openLinkedTable();
    };
    window.addEventListener("hashchange", onScan);
    return () => window.removeEventListener("hashchange", onScan);
  }, [openLinkedTable]);
  /** A guest who scanned the chosen table's card is never asked for its code. */
  const codeKnown = knownCode?.table === tableChoice;

  const refresh = useCallback(async () => {
    if (!token) return;
    const request = ++stateRequest.current;
    try {
      const result = await guestApi<GuestState>(token, "state");
      if (request !== stateRequest.current) return;
      setState(result);
      setRefreshError("");
    } catch (caught) {
      if (request !== stateRequest.current) return;
      if (caught instanceof ApiError && caught.status === 401) {
        store(KEYS.guest, null);
        forgetOrderKey();
        if (fromDesk()) clearCart(); // On a staff tablet the next guests start with an empty basket.
        setToken("");
        setState(null);
        setTableOpen(true);
        setError(errorMessage(caught));
      } else setRefreshError(errorMessage(caught));
    }
  }, [token, clearCart, forgetOrderKey, setError]);

  useEffect(() => {
    if (!token) return;
    let running = false;
    const poll = async () => {
      if (running || document.hidden || submitting.current) return;
      running = true;
      try {
        await refresh();
      } finally {
        running = false;
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 5000);
    const onVisible = () => void poll();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      discardStateRequests();
    };
  }, [token, refresh, discardStateRequests]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  /** Whether the guest may leave the current bill. Returns true when they are already where they asked to be. */
  const alreadySeated = async () => {
    if (!token) return false;
    let current: GuestState;
    try {
      current = await guestApi<GuestState>(token, "state");
      setState(current);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) return false;
      throw caught;
    }
    if (current.session.status !== "open") return false;
    if (tableChoice === table && !inviteCode.trim()) return true;
    if (current.orders.some((order) => order.status !== "cancelled"))
      throw Error(
        "Your current bill is still open. Settle it with the team before starting or joining another bill.",
      );
    return false;
  };

  /** Turns the page over to a new seat, or to none while the host decides. */
  const moveTo = useCallback(
    (seat: { token: string; table: number } | null) => {
      discardStateRequests();
      forgetOrderKey();
      setToken(seat?.token ?? "");
      if (seat) setTable(seat.table);
      setState(null);
      setTip("0");
      setSplit("1");
      setReviewed(false);
      setComment("");
      setRating(5);
      setReceiptEmail("");
      setEmailSent(false);
      resetGames();
      store(KEYS.guest, seat && { token: seat.token, table: seat.table });
    },
    [discardStateRequests, forgetOrderKey, resetGames],
  );
  const settleIn = useCallback(
    (seat: WaitingSeat) => {
      moveTo(seat);
      // The next guest at a staff tablet must not collect this guest's points.
      if (!fromDesk()) storeText(KEYS.loyalty, seat.loyaltyToken);
      setTableOpen(false);
      setInviteCode("");
      setError("");
      setToast(`Welcome to table ${seat.table}. Make yourself at home.`);
    },
    [moveTo, setError],
  );
  const refused = useCallback(
    (message: string) => {
      setError(message);
      setTableOpen(true);
    },
    [setError],
  );
  const seatCheck = useSeatCheck(settleIn, refused);
  /** Several named guests on one bill per table. */
  const sharedTable = features.includes("sharedtable") || phoneAsked;
  const cardCode = codeKnown ? knownCode.code : tableCode.trim();
  /** What proves that this guest is at the table: an invite, or the code on its card. */
  const atTable = () => ({ table: tableChoice, ...(inviteCode.trim() ? { inviteCode: inviteCode.trim() } : { tableCode: cardCode }) });

  const seatFailed = (caught: unknown) => {
    const reason = caught instanceof ApiError ? caught.payload.code : "";
    // The card was replaced since this phone scanned it. Forgetting the old code shows the box to type the new one.
    if (codeKnown && reason === "table_code_not_valid") rememberCode(null);
    if (reason === "phone_check_needed") {
      setPhoneAsked(true);
      // The guest was quicker than the menu, so no number was sent. The dialog asks for it now.
      if (!sharedTable) {
        setError("");
        return;
      }
      seatCheck.forgetPhone();
    }
    if (reason === "code_expired") seatCheck.setCode("");
    setError(errorMessage(caught));
  };
  const askForCode = async () => {
    if (joining || submitting.current) return;
    setJoining(true);
    setError("");
    try {
      await seatCheck.sendCode(atTable());
    } catch (caught) {
      seatFailed(caught);
    } finally {
      setJoining(false);
    }
  };

  const takeSeat = async ({ withoutPhone = false } = {}) => {
    if (joining || submitting.current) return;
    setJoining(true);
    setError("");
    try {
      if (await alreadySeated()) {
        setTableOpen(false);
        return;
      }
      const code = inviteCode.trim();
      let guest = {};
      if (sharedTable) {
        const phonePass = withoutPhone ? "" : (seatCheck.known?.pass ?? (await seatCheck.confirmCode()));
        seatCheck.rememberName();
        guest = { name: seatCheck.name.trim(), phonePass };
      }
      const seat = await guestApi<{ token: string; loyaltyToken: string; waiting?: boolean }>(token, code ? "joinSession" : "session", {
        ...atTable(),
        ...guest,
        loyaltyToken: readText(KEYS.loyalty),
      });
      if (!code) rememberCode({ table: tableChoice, code: cardCode });
      setTableCode("");
      const taken = { token: seat.token, loyaltyToken: seat.loyaltyToken, table: tableChoice };
      if (seat.waiting) {
        moveTo(null);
        seatCheck.wait(taken);
      } else {
        seatCheck.wait(null);
        settleIn(taken);
      }
      // A staff tablet serves other guests next. They must not find this guest's name and number.
      if (fromDesk()) {
        seatCheck.forgetPhone();
        seatCheck.setName("");
        seatCheck.setPhone("");
      }
    } catch (caught) {
      seatFailed(caught);
    } finally {
      setJoining(false);
    }
  };

  /** Sends one guest action, then refreshes. Returns null when it failed, with the reason in `error`. */
  const act = async <T = unknown>(action: string, body: Record<string, unknown>, success?: string): Promise<T | null> => {
    setBusy(action);
    setError("");
    try {
      const result = await guestApi<T>(token, action, body);
      await refresh();
      if (success) setToast(success);
      return result;
    } catch (caught) {
      if (caught instanceof ApiError && caught.payload.code === "menu_changed") {
        forgetOrderKey();
        await loadMenu();
      }
      setError(errorMessage(caught));
      return null;
    } finally {
      setBusy("");
    }
  };

  const openDish = (item: MenuItem) => {
    setDish(item);
    setEditing(null);
    setWithAddOn(false);
    setPortion("full");
    setSpice(item.spice === "None" || item.spice === "Mild" ? "mild" : "medium");
    setNote("");
    setQuantity(1);
  };
  /** Opens a dish that is already in the draft, with the choices the guest made. */
  const editLine = (line: CartLine) => {
    const item = menu.find((entry) => entry.id === line.menuId);
    if (!item) return;
    setDish(item);
    setEditing(line.key);
    setWithAddOn(line.addOn);
    setPortion(line.portion);
    setSpice(line.spice);
    setNote(line.note);
    setQuantity(line.quantity);
  };
  const dishPrice = dish ? (servingPrice(dish, portion, withAddOn) ?? dish.price) : 0;

  const addToCart = () => {
    if (!dish || submitting.current) return;
    const addOnName = menu.find((item) => item.id === dish.addon?.menuId)?.name ?? "meal add-on";
    putLine(
      {
        key: `${dish.id}:${portion}:${spice}:${note.trim()}:${withAddOn}`,
        menuId: dish.id,
        name: dish.name + (withAddOn ? ` + ${addOnName}` : ""),
        price: dishPrice,
        quantity,
        portion,
        spice,
        note: note.trim(),
        addOn: withAddOn,
      },
      editing,
    );
    setToast(editing ? `${dish.name} updated.` : `${dish.name} added to your order.`);
    setDish(null);
  };

  const cartCount = cart.reduce((sum, line) => sum + line.quantity, 0);
  const cartTotal = cart.reduce((sum, line) => sum + line.price * line.quantity, 0);

  const sendOrder = async () => {
    if (submitting.current) return;
    if (!token) {
      setTableOpen(true);
      return;
    }
    if (!cart.length) return;
    submitting.current = true;
    setSending(true);
    setOrderFailed(false);
    try {
      const placed = await act(
        "order",
        {
          items: cart.map(({ menuId, quantity, portion, spice, note, addOn }) => ({
            menuId,
            quantity,
            portion,
            spice,
            note,
            addOn,
          })),
          expectedTotal: Math.round(cartTotal * 100) / 100,
          idempotencyKey: takeOrderKey(),
        },
        "Your order is with the floor team. They’ll send it to the kitchen.",
      );
      if (placed) {
        clearCart();
        setCartOpen(false);
        setTab("orders");
      } else setOrderFailed(true);
    } finally {
      submitting.current = false;
      setSending(false);
    }
  };

  const categories = useMemo(() => [ALL_DISHES, ...new Set(menu.map((item) => item.category))], [menu]);
  const sections = useMemo(
    () => [
      ALL_SECTIONS,
      ...new Set(
        menu
          .filter((item) => category === ALL_DISHES || item.category === category)
          .map((item) => item.section),
      ),
    ],
    [menu, category],
  );
  const query = search.trim().toLowerCase();
  const showSoldOut = features.includes("service");
  const results = useMemo(
    () =>
      menu.filter(
        (item) =>
          (item.available || showSoldOut) &&
          (category === ALL_DISHES || item.category === category) &&
          (section === ALL_SECTIONS || item.section === section) &&
          (!vegOnly || item.veg) &&
          `${item.name} ${item.description} ${item.category} ${item.section}`.toLowerCase().includes(query),
      ),
    [menu, category, section, vegOnly, query, showSoldOut],
  );
  // A new search or filter starts again from the first page.
  const filterKey = JSON.stringify([category, section, vegOnly, query]);
  const visibleCount = paging.key === filterKey ? paging.count : PAGE_SIZE;
  const showMore = () => setPaging({ key: filterKey, count: visibleCount + PAGE_SIZE });
  const clearFilters = () => {
    setSearch("");
    setCategory(ALL_DISHES);
    setSection(ALL_SECTIONS);
    setVegOnly(false);
  };

  const orders = state?.orders ?? [];
  /** At a shared table "Your meal" follows this guest's own orders. The bill has everybody's. */
  const myOrders = orders.filter((order) => order.mine !== false);
  const activeOrders = orders.filter((order) => order.status !== "cancelled");
  const bill = state?.bill;
  const subtotal = bill?.subtotal ?? 0;
  const tax = bill?.tax ?? 0;
  const billTip = bill?.tip ?? 0;
  const billTotal = bill?.total ?? 0;
  const paid = bill?.paid === true;
  const paymentRequested = bill?.paymentRequested === true;
  const onlinePending = paymentRequested && state?.session.paymentMethod === "razorpay";
  const shares = state?.shares ?? [];
  const locked = paid || paymentRequested;
  const amountDue = locked ? billTotal : subtotal + tax + (Number(tip) || 0);
  const splitCount = locked ? (bill?.split ?? 1) : Number(split);
  const perPerson = Math.ceil(Math.round(amountDue * 100) / splitCount) / 100;

  /** Opens checkout for the whole bill, or for one guest's share. */
  const payOnline = async (shareId?: string) => {
    if (!state?.integrations.onlinePayments) return;
    if (state.integrations.challengeKey && !challengeToken) {
      setError("Complete checkout verification first.");
      return;
    }
    setPaying(true);
    setError("");
    const share = shareId ? { shareId } : {};
    try {
      const Razorpay = await loadRazorpay();
      setChallengeRound((current) => current + 1); // Each challenge token works once.
      const order = await guestApi<{
        keyId: string;
        amount: number;
        currency: string;
        orderId: string;
        testMode: boolean;
      }>(token, shareId ? "shareRazorpayOrder" : "razorpayOrder", {
        challengeToken,
        ...share,
        tip: paymentRequested ? billTip : Number(tip) || 0,
        split: splitCount,
      });
      await refresh();
      let completed = false;
      const checkout = new Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: words.checkout,
        description: order.testMode ? "TEST MODE · no real dining order" : "Table dining bill",
        order_id: order.orderId,
        theme: { color: "#4e1521" },
        handler: (success) => {
          completed = true;
          void confirmCheckout({ ...success, ...share });
        },
        modal: {
          ondismiss: () => {
            if (completed) return;
            setPaying(false);
            setToast("Checkout closed. Check the verified payment status before trying another method.");
            void refresh();
          },
        },
      });
      checkout.on("payment.failed", (failure) => {
        setError(
          failure.error?.description ??
            "Payment could not be completed. No successful payment has been confirmed.",
        );
        void refresh();
      });
      checkout.open();
    } catch (caught) {
      setError(errorMessage(caught));
      setPaying(false);
    }
  };
  const confirmCheckout = async (success: Record<string, unknown>) => {
    const forShare = Boolean(success.shareId);
    try {
      const result = await guestApi<{ paid: boolean }>(
        token,
        forShare ? "shareRazorpayVerify" : "razorpayVerify",
        success,
      );
      await refresh();
      if (result.paid)
        setToast(
          forShare
            ? "Your share is verified. The remaining table balance is shown below."
            : "Payment verified. Your receipt is ready.",
        );
      else setError("Payment is awaiting confirmation. Please speak to the team before paying again.");
    } catch (caught) {
      setError(
        `${errorMessage(caught)} If money was debited, ask the team to check the payment before trying again.`,
      );
      await refresh();
    } finally {
      setPaying(false);
    }
  };

  const downloadReceipt = async () => {
    setDownloading(true);
    setError("");
    try {
      const response = await apiFetch("/api/restaurant?action=receipt", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        const payload = (await response.json()) as { error?: string };
        throw Error(payload.error || "Could not download the receipt.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `orchid-table-${table}-receipt.txt`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setDownloading(false);
    }
  };

  const playGame = async (operation: "create" | "join" | "move" | "reset", details: Record<string, unknown> = {}) => {
    const result = await act<{ game: Game }>("game", { operation, ...details });
    if (result) setGame(result.game);
  };

  return {
    ...games,
    act,
    activeOrders,
    addToCart,
    amountDue,
    askForCode,
    billTip,
    billTotal,
    busy,
    cart,
    cartCount,
    cartOpen,
    cartTotal,
    categories,
    category,
    challengeRound,
    changeQuantity,
    clearFilters,
    codeKnown,
    comment,
    dish,
    dishPrice,
    downloadReceipt,
    downloading,
    editLine,
    editing,
    emailSent,
    error,
    features,
    inviteCode,
    joining,
    loadMenu,
    menu,
    menuError,
    menuLoading,
    myOrders,
    note,
    onlinePending,
    openDish,
    orders,
    paid,
    payOnline,
    paying,
    paymentRequested,
    perPerson,
    playGame,
    portion,
    quantity,
    rating,
    receiptEmail,
    refresh,
    results,
    reviewed,
    search,
    seatCheck,
    section,
    sections,
    sendOrder,
    sending,
    /** Why the last order was not sent. The basket shows it, because on a phone it covers the page message. */
    orderError: orderFailed ? actionError : "",
    setCartOpen,
    setCategory,
    setChallengeToken,
    setComment,
    setDish,
    setEmailSent,
    setError,
    setInviteCode,
    setNote,
    setPortion,
    setQuantity,
    setRating,
    setReceiptEmail,
    setReviewed,
    setSearch,
    setSection,
    setSpice,
    setSplit,
    setTab,
    setTableChoice,
    setTableCode,
    setTableOpen,
    setTip,
    setToast,
    setUtility,
    setVegOnly,
    setWithAddOn,
    sharedTable,
    shares,
    showMore,
    spice,
    split,
    splitCount,
    state,
    subtotal,
    tab,
    table,
    tableChoice,
    tableCode,
    tableOpen,
    takeSeat,
    tax,
    tip,
    toast,
    token,
    utility,
    vegOnly,
    visibleCount,
    withAddOn,
    words,
  };
}

export type Dining = ReturnType<typeof useDining>;
