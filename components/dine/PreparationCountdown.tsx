"use client";

import { useEffect, useState } from "react";

/** Counts down to the time staff set. The target comes from the server, so a refresh keeps its place. */
export function PreparationCountdown({ target }: { target: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="dine-eta" role="status">
      {target ? (
        target > now ? (
          <>
            <strong>
              {Math.floor((target - now) / 60_000)}:
              {String(Math.floor((target - now) / 1000) % 60).padStart(2, "0")}
            </strong>
            <span>Staff estimate remaining · may change</span>
          </>
        ) : (
          <span>
            The preparation estimate has passed. The kitchen is still working; ask the team for an update.
          </span>
        )
      ) : (
        <span>The kitchen has not set a preparation estimate yet.</span>
      )}
    </div>
  );
}
