"use client";

import { type FormEvent, useState } from "react";
import { ISSUE_CATEGORIES } from "@/lib/shared/operations";
import type { Dining } from "./useDining";

const ISSUE_STATUS = { open: "Sent to the team", acknowledged: "The team is looking into it", resolved: "Taken care of" };

/** Free-text help and private reports. Shown only while the service features are on. */
export function ServiceExtras({ dining }: { dining: Dining }) {
  const { act, busy, setTableOpen, state, token } = dining;
  const [help, setHelp] = useState("");
  const [message, setMessage] = useState("");
  const [category, setCategory] = useState<string>(ISSUE_CATEGORIES[0]);
  const helpWaiting = state?.requests.some((request) => request.kind === "other" && request.status === "open");
  async function send(event: FormEvent, action: string, body: Record<string, unknown>, notice: string, clear: () => void) {
    event.preventDefault();
    if (!token) {
      setTableOpen(true);
      return;
    }
    if (await act(action, body, notice)) clear();
  }
  return (
    <div className="dine-service-extras">
      <form onSubmit={(event) => void send(event, "request", { kind: "other", note: help }, "Your request is with the floor team.", () => setHelp(""))}>
        <h3>Something else?</h3>
        <label className="dine-field">
          What can we bring or help with?
          <input required maxLength={200} value={help} onChange={(event) => setHelp(event.target.value)} />
        </label>
        <button className="dine-outline" disabled={!!busy || helpWaiting}>
          {helpWaiting ? "Request sent" : "Ask the team"}
        </button>
      </form>
      <form onSubmit={(event) => void send(event, "issueReport", { category, message }, "Your report is with the team.", () => setMessage(""))}>
        <h3>Tell us privately</h3>
        <p className="dine-small">Only the restaurant team sees this. Other guests at your table do not.</p>
        <label className="dine-field">
          Subject
          <select value={category} onChange={(event) => setCategory(event.target.value)}>
            {ISSUE_CATEGORIES.map((entry) => (
              <option key={entry}>{entry}</option>
            ))}
          </select>
        </label>
        <label className="dine-field">
          What went wrong?
          <textarea required maxLength={500} value={message} onChange={(event) => setMessage(event.target.value)} />
        </label>
        <button className="dine-outline" disabled={!!busy}>
          Send privately
        </button>
        {state?.issues?.map((issue) => (
          <p key={issue.id} className="dine-small">
            {`${issue.category}: ${issue.message} · `}
            <strong>{ISSUE_STATUS[issue.status]}</strong>
          </p>
        ))}
      </form>
    </div>
  );
}
