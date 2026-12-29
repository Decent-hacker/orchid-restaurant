"use client";

import { useEffect, useRef, useState } from "react";
import type { StaffState } from "@/lib/shared/types";

const KEY = "orchid.staff.sound";

/** Everything staff should hear about, by id, so an item alerts once and a refresh stays quiet. */
function waiting(data: StaffState) {
  const { operations } = data;
  return [
    ...data.orders.filter((order) => order.status === "submitted").map((order) => order.id),
    ...data.requests.filter((request) => !request.acknowledgedAt).map((request) => request.id),
    ...(operations?.joins ?? []).map((join) => join.id),
    ...(operations?.issues ?? []).filter((issue) => issue.status === "open").map((issue) => issue.id),
    ...(operations?.arrivals ?? []).filter((booking) => booking.arrivedAt).map((booking) => `arrived:${booking.id}`),
    ...(operations?.waitlist ?? []).filter((party) => party.status === "waiting").map((party) => party.id),
    ...(operations?.preorders ?? []).filter((preorder) => preorder.status === "submitted").map((preorder) => `preorder:${preorder.booking.id}`),
  ];
}

function chime(audio: AudioContext) {
  for (const [index, frequency] of [660, 880].entries()) {
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    const start = audio.currentTime + index * 0.18;
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0.12, start);
    volume.gain.exponentialRampToValueAtTime(0.001, start + 0.35);
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(start + 0.35);
  }
}

/** Counts waiting items in the page title and plays a short sound for new ones. Sound stays off until staff turn it on. */
export function useStaffAlerts(data: StaffState | null) {
  const [sound, setSound] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const known = useRef<Set<string> | null>(null);
  const enabled = data?.operations?.features.includes("service") ?? false;

  useEffect(() => {
    if (!enabled || !data) return;
    const ids = waiting(data);
    const isNew = known.current && ids.some((id) => !known.current!.has(id));
    known.current = new Set(ids);
    if (isNew && sound && audio.current) chime(audio.current);
    const title = document.title.replace(/^\(\d+\) /, "");
    document.title = ids.length ? `(${ids.length}) ${title}` : title;
  }, [data, enabled, sound]);

  // Browsers allow sound only after a click, so a reload needs one click to bring it back.
  const toggleSound = () => {
    const next = !sound;
    if (next) {
      audio.current ??= new AudioContext();
      void audio.current.resume();
      chime(audio.current);
    }
    setSound(next);
    try {
      localStorage.setItem(KEY, next ? "on" : "off");
    } catch {
      // Private browsing can refuse storage. The switch still works for this visit.
    }
  };
  return { enabled, sound, toggleSound };
}
