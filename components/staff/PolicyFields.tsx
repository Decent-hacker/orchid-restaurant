import { type BookingBlock, type BookingPolicy, type BookingTable, formatTime, todayInKolkata } from "@/lib/shared/booking";

const NUMBERS = [
  ["interval", "Slot interval (min)"],
  ["duration", "Visit duration (min)"],
  ["buffer", "Between bookings (min)"],
  ["notice", "Advance notice (min)"],
  ["horizon", "Booking horizon (days)"],
  ["cutoff", "Change cutoff (min)"],
] as const;

const toMinutes = (time: string) => {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return hours * 60 + minutes;
};

/** The editable booking rules. Nothing is saved until the form around it is submitted. */
export function PolicyFields({
  policy,
  onChange,
}: {
  policy: BookingPolicy;
  onChange: (policy: BookingPolicy) => void;
}) {
  const set = (change: Partial<BookingPolicy>) => onChange({ ...policy, ...change });
  const setTable = (index: number, change: Partial<BookingTable>) =>
    set({ tables: policy.tables.map((table, at) => (at === index ? { ...table, ...change } : table)) });
  const setBlock = (index: number, change: Partial<BookingBlock>) =>
    set({ blocks: policy.blocks.map((block, at) => (at === index ? { ...block, ...change } : block)) });
  return (
    <>
      <label>
        Accept reservations
        <input
          type="checkbox"
          checked={policy.enabled}
          onChange={(event) => set({ enabled: event.target.checked })}
        />
      </label>
      <div className="booking-grid">
        <label>
          Opening time
          <input
            required
            type="time"
            value={formatTime(policy.open)}
            onChange={(event) => set({ open: toMinutes(event.target.value) })}
          />
        </label>
        <label>
          Closing time
          <input
            required
            type="time"
            value={formatTime(policy.close)}
            onChange={(event) => set({ close: toMinutes(event.target.value) })}
          />
        </label>
        {NUMBERS.map(([field, label]) => (
          <label key={field}>
            {label}
            <input
              required
              type="number"
              min={0}
              value={policy[field]}
              onChange={(event) => set({ [field]: Number(event.target.value) })}
            />
          </label>
        ))}
      </div>
      <h3>Tables</h3>
      {policy.tables.map((table, index) => (
        <div key={index} className="booking-grid">
          <label>
            Table
            <input type="text" value={table.id} onChange={(event) => setTable(index, { id: event.target.value })} />
          </label>
          <label>
            Seats
            <input
              type="number"
              value={table.seats}
              onChange={(event) => setTable(index, { seats: Number(event.target.value) })}
            />
          </label>
          <label>
            Area
            <input
              type="text"
              value={table.area}
              onChange={(event) => setTable(index, { area: event.target.value })}
            />
          </label>
          <label>
            Active
            <input
              type="checkbox"
              checked={table.active}
              onChange={(event) => setTable(index, { active: event.target.checked })}
            />
          </label>
          <button type="button" onClick={() => set({ tables: policy.tables.filter((_, at) => at !== index) })}>
            Remove table
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => set({ tables: [...policy.tables, { id: "", area: "", seats: 4, active: true }] })}
      >
        Add table
      </button>
      <h3>Closures (IST)</h3>
      {policy.blocks.map((block, index) => (
        <div key={index} className="booking-grid">
          <label>
            day
            <input
              required
              type="date"
              value={block.day}
              onChange={(event) => setBlock(index, { day: event.target.value })}
            />
          </label>
          <label>
            start
            <input
              required
              type="time"
              value={formatTime(block.start)}
              onChange={(event) => setBlock(index, { start: toMinutes(event.target.value) })}
            />
          </label>
          <label>
            end
            <input
              required
              type="time"
              value={formatTime(block.end)}
              onChange={(event) => setBlock(index, { end: toMinutes(event.target.value) })}
            />
          </label>
          <button type="button" onClick={() => set({ blocks: policy.blocks.filter((_, at) => at !== index) })}>
            Remove closure
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => set({ blocks: [...policy.blocks, { day: todayInKolkata(), start: 0, end: 1439 }] })}
      >
        Add closure
      </button>
    </>
  );
}
