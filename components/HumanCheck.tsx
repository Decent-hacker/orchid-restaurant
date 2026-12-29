"use client";

import { useEffect, useRef, useState } from "react";

interface Turnstile {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      appearance: "always" | "interaction-only";
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
    },
  ): string;
  remove(widget: string): void;
}
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

/** Cloudflare Turnstile check. The server validates the token it returns, which works once and for one action. */
export function HumanCheck({
  siteKey,
  action,
  onToken,
}: {
  siteKey: string;
  action: "checkout" | "booking" | "waitlist";
  onToken: (token: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let widget: string | undefined;
    const render = () => {
      if (!container.current || !window.turnstile) return;
      widget = window.turnstile.render(container.current, {
        sitekey: siteKey,
        action,
        // Checkout always shows it. Elsewhere it stays out of sight unless a visitor has to do something.
        appearance: action === "checkout" ? "always" : "interaction-only",
        callback: onToken,
        "expired-callback": () => onToken(""),
        "error-callback": () => {
          onToken("");
          setFailed(true);
        },
      });
    };
    const onError = () => setFailed(true);
    let script = document.querySelector<HTMLScriptElement>("script[data-orchid-challenge]");
    if (!script) {
      script = document.createElement("script");
      script.dataset.orchidChallenge = "1";
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      document.head.appendChild(script);
    }
    if (window.turnstile) render();
    else script.addEventListener("load", render);
    script.addEventListener("error", onError);
    return () => {
      script.removeEventListener("load", render);
      script.removeEventListener("error", onError);
      if (widget) window.turnstile?.remove(widget);
      onToken("");
    };
  }, [siteKey, action, onToken]);
  return (
    <div>
      <div ref={container} />
      {failed && (
        <p role="alert">
          Verification could not load. Refresh to try again
          {action === "booking" ? ", or call +91 91288 18825." : "."}
        </p>
      )}
    </div>
  );
}
