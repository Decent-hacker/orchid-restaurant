"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError, guestApi } from "@/lib/client/api";
import { fromDesk as openedByStaff, KEYS, readStored, store } from "./storage";

/** A mobile number this browser has proved, so the same guest is not asked again. */
interface KnownPhone {
  pass: string;
  phoneEnd: string;
  name: string;
}
/** A seat the host has not said yes to. Its token starts to work when they do. */
export interface WaitingSeat {
  token: string;
  loyaltyToken: string;
  table: number;
}
interface SentCode {
  checkId: string;
  /** Shown only by a test copy without a text message service. */
  testCode?: string;
}

/** Name, mobile number and code for a seat at a shared table, and the wait for the host's yes. */
export function useSeatCheck(onAccepted: (seat: WaitingSeat) => void, onRefused: (message: string) => void) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [known, setKnown] = useState<KnownPhone | null>(null);
  const [sent, setSent] = useState<SentCode | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const [waiting, setWaiting] = useState<WaitingSeat | null>(null);
  /** Opened from the staff floor plan. It only shows the button: the server checks who is signed in. */
  const [fromDesk, setFromDesk] = useState(false);

  useEffect(() => {
    const kept = readStored<KnownPhone>(KEYS.phone);
    if (kept?.pass) {
      setKnown(kept);
      setName(kept.name);
    }
    setWaiting(readStored<WaitingSeat>(KEYS.waiting));
    setFromDesk(openedByStaff());
  }, []);

  const counting = resendIn > 0;
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => setResendIn((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => clearInterval(timer);
  }, [counting]);

  const wait = useCallback((seat: WaitingSeat | null) => {
    store(KEYS.waiting, seat);
    setWaiting(seat);
  }, []);

  /** If the message is lost, the request still ends by itself after ten minutes. */
  const stopWaiting = () => {
    if (waiting) void guestApi(waiting.token, "joinStop", {}).catch(() => undefined);
    wait(null);
  };

  useEffect(() => {
    if (!waiting) return;
    let stopped = false;
    let running = false;
    const ask = async () => {
      if (running || document.hidden) return;
      running = true;
      try {
        const { status } = await guestApi<{ status: "waiting" | "accepted" | "declined" | "ended" }>(waiting.token, "joinStatus", {});
        if (stopped || status === "waiting") return;
        wait(null);
        if (status === "accepted") onAccepted(waiting);
        else
          onRefused(
            status === "declined"
              ? "The guests at this table did not let you in. Please speak to the team."
              : "Your request to join has ended. You can ask again.",
          );
      } catch (caught) {
        // Without a connection the phone keeps asking. The feature being switched off ends the wait.
        if (!stopped && caught instanceof ApiError && caught.payload.code === "unknown_action") wait(null);
      } finally {
        running = false;
      }
    };
    void ask();
    const timer = setInterval(() => void ask(), 3000);
    const onVisible = () => void ask();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [waiting, wait, onAccepted, onRefused]);

  const forgetPhone = useCallback(() => {
    store(KEYS.phone, null);
    setKnown(null);
    setSent(null);
    setCode("");
  }, []);
  const sendCode = async (at: Record<string, unknown>) => {
    const { resendIn: seconds, ...reply } = await guestApi<SentCode & { resendIn: number }>("", "phoneCode", { ...at, phone });
    setSent(reply);
    setCode("");
    setResendIn(seconds);
  };
  /** Returns the pass, because the seat is taken in the same step. */
  const confirmCode = async () => {
    const reply = await guestApi<{ pass: string; phoneEnd: string }>("", "phoneVerify", { checkId: sent?.checkId ?? "", code });
    const next = { ...reply, name: name.trim() };
    store(KEYS.phone, next);
    setKnown(next);
    setSent(null);
    setCode("");
    return next.pass;
  };
  const rememberName = () => {
    if (known && known.name !== name.trim()) store(KEYS.phone, { ...known, name: name.trim() });
  };

  return { code, confirmCode, forgetPhone, fromDesk, known, name, phone, rememberName, resendIn, sendCode, sent, setCode, setName, setPhone, setSent, stopWaiting, wait, waiting };
}
