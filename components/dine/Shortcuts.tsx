import { UTILITIES, type Utility } from "./constants";

/** The "while you wait" row shown under the meal and service tabs. */
export function Shortcuts({
  eyebrow,
  title,
  onOpen,
}: {
  eyebrow: string;
  title: string;
  onOpen: (utility: Utility) => void;
}) {
  return (
    <div className="dine-while">
      <div>
        <span className="dine-eyebrow">{eyebrow}</span>
        <h3>{title}</h3>
      </div>
      <div>
        {UTILITIES.map((entry) => (
          <button key={entry.id} onClick={() => onOpen(entry.id)}>
            <entry.icon size={22} />
            <span>{entry.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
