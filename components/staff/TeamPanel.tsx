"use client";

import { LoaderCircle, UserPlus } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { errorMessage, staffApi } from "@/lib/client/api";
import type { MemberRole, TeamMember, TeamState } from "@/lib/shared/types";
import { EmptyState } from "./parts";

const moment = (at: number) =>
  new Date(at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const lastSeen = (member: TeamMember) => {
  if (!member.lastSignIn) return "Has not signed in yet";
  return `${member.signedIn ? "Signed in now" : "Signed out"} · last sign-in ${moment(member.lastSignIn)}`;
};

/** One key for each person, and who did what. Shown only to whoever signed in with the main key. */
export function TeamPanel() {
  const [team, setTeam] = useState<TeamState | null>(null);
  const [name, setName] = useState("");
  const [role, setRole] = useState<MemberRole>("full");
  const [issued, setIssued] = useState<{ name: string; key: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(() => staffApi<TeamState>("team").then(setTeam), []);
  useEffect(() => {
    load().catch((caught: unknown) => setError(errorMessage(caught)));
  }, [load]);

  async function change(action: string, body: Record<string, unknown>, busyKey: string) {
    setBusy(busyKey);
    setError("");
    try {
      const { name: person, key } = await staffApi<{ name?: string; key?: string }>(action, body);
      setIssued(person && key ? { name: person, key } : null);
      await load();
      return true;
    } catch (caught) {
      setError(errorMessage(caught));
      return false;
    } finally {
      setBusy("");
    }
  }
  async function add(event: FormEvent) {
    event.preventDefault();
    if (await change("teamAdd", { name, role }, "add")) setName("");
  }

  return (
    <>
      <div className="staff-section-heading">
        <h2>Everyone has their own key</h2>
        <p>
          The history then shows who did what. Keep the main key for yourself. A kitchen key shows the dishes to cook and
          nothing about guests, bills or settings.
        </p>
      </div>
      {error && (
        <p className="staff-alert" role="alert">
          {error}
        </p>
      )}
      {issued && (
        <div className="staff-success staff-team-key" role="status">
          <span>
            {`Key for ${issued.name}: `}
            <strong>{issued.key}</strong>
            {" Write it down now. It is not shown again."}
          </span>
        </div>
      )}
      <section className="reservation-admin">
        <form onSubmit={(event) => void add(event)}>
          <div className="booking-grid">
            <label>
              Name
              <input required maxLength={40} value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" />
            </label>
            <label>
              Their key opens
              <select value={role} onChange={(event) => setRole(event.target.value as MemberRole)}>
                <option value="full">The whole service desk</option>
                <option value="kitchen">Only the kitchen screen</option>
              </select>
            </label>
          </div>
          <button className="staff-secondary" disabled={!!busy || !name.trim()}>
            {busy === "add" ? <LoaderCircle size={16} className="staff-spin" /> : <UserPlus size={16} />}
            {" Add to the team"}
          </button>
        </form>
      </section>
      {team && !team.members.length && (
        <EmptyState title="Nobody has a key of their own yet" description="Until you add someone, everybody signs in with the main key and the history cannot tell them apart." />
      )}
      {!!team?.members.length && (
        <div className="staff-request-grid">
          {team.members.map((member) => (
            <article key={member.id} className="staff-request staff-operations-card">
              <div>
                {member.role === "kitchen" && <p className="staff-eyebrow">KITCHEN SCREEN ONLY</p>}
                <h3>{member.name}</h3>
                <p>{lastSeen(member)}</p>
              </div>
              <div className="staff-operations-actions">
                <button
                  className="staff-secondary"
                  disabled={!!busy}
                  onClick={() => {
                    if (!window.confirm(`Make a new key for ${member.name}? The old key stops working at once and ${member.name} is signed out everywhere.`)) return;
                    void change("teamKey", { id: member.id }, member.id);
                  }}
                >
                  New key
                </button>
                <button
                  className="staff-text-button"
                  disabled={!!busy}
                  onClick={() => {
                    if (!window.confirm(`Remove ${member.name}? They are signed out at once. Their name stays in the history.`)) return;
                    void change("teamRemove", { id: member.id }, member.id);
                  }}
                >
                  Remove
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
      <h2 className="staff-history-title">Who did what</h2>
      {team?.history.length ? (
        <ul className="staff-history">
          {team.history.map((entry) => (
            <li key={entry.id}>
              <span>{moment(entry.at)}</span>
              <span>
                <strong>{entry.who ?? "Main key"}</strong> {entry.what}
                {entry.table && ` · table ${entry.table}`}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="staff-muted">{team ? "Nothing has been recorded yet." : "Loading the history…"}</p>
      )}
    </>
  );
}
