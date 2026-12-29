"use client";

import Link from "next/link";
import { type ReactNode, useSyncExternalStore } from "react";

const subscribe = (notify: () => void) => {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
};

/** Private codes travel after the #, which browsers never send to the server or to other sites. */
export const usePrivateCode = () =>
  useSyncExternalStore(
    subscribe,
    () => decodeURIComponent(window.location.hash.slice(1)),
    () => null,
  );

export function PrivatePage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main id="main" className="orchid-booking private-page">
      <Link prefetch={false} href="/">
        Orchid Restaurant
      </Link>
      <h1>{title}</h1>
      {children}
    </main>
  );
}
