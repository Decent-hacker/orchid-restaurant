import { Utensils } from "lucide-react";

export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="staff-stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
export function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="staff-empty">
      <Utensils size={28} strokeWidth={1.2} />
      <h3>{title}</h3>
      <p>{description}</p>
    </div>
  );
}

/** Sends one staff change, refreshes the desk and shows the notice. `busyKey` marks the card that is working. */
export type StaffAction = (
  action: string,
  body: Record<string, unknown>,
  notice: string,
  busyKey?: string,
) => Promise<void>;
