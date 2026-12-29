"use client";

import { LoaderCircle, UtensilsCrossed } from "lucide-react";
import { TABLES } from "@/lib/shared/tables";
import { Modal } from "./Modal";
import { SeatCheck, WaitingForHost } from "./SeatCheck";
import type { Dining } from "./useDining";

export function TableDialog({ dining }: { dining: Dining }) {
  const { askForCode, codeKnown, error, inviteCode, joining, seatCheck, setInviteCode, setTableChoice, setTableCode, setTableOpen, sharedTable, tableChoice, tableCode, takeSeat } =
    dining;
  /** A shared table first sends a code to the guest's phone. */
  const needsCode = sharedTable && !seatCheck.known && !seatCheck.sent;
  if (sharedTable && seatCheck.waiting)
    return (
      <Modal title="Almost at your table." onClose={() => setTableOpen(false)}>
        <WaitingForHost dining={dining} />
      </Modal>
    );
  return (
    <Modal title="A place at your table." onClose={() => setTableOpen(false)}>
      <p>
        Choose the number on your table, or scan its QR code. Your orders and requests will go to this table.
      </p>
      <label className="dine-field">
        Table number
        <select value={tableChoice} onChange={(event) => setTableChoice(Number(event.target.value))}>
          {TABLES.map((number) => (
            <option key={number} value={number}>
              Table {number}
            </option>
          ))}
        </select>
      </label>
      {!codeKnown && (
        <label className="dine-field">
          {"Table code "}
          <span>Printed on the table’s card · not needed with an invite</span>
          <input
            maxLength={12}
            value={tableCode}
            onChange={(event) => setTableCode(event.target.value.toUpperCase())}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="Scan the QR code, or type it here"
          />
        </label>
      )}
      <label className="dine-field">
        {"Shared bill invite code "}
        <span>Optional · join guests already at this table</span>
        <input
          maxLength={10}
          value={inviteCode}
          onChange={(event) => setInviteCode(event.target.value.toUpperCase())}
          placeholder={sharedTable ? "Leave blank if you have none" : "Leave blank for a new bill"}
        />
      </label>
      {sharedTable && <SeatCheck dining={dining} />}
      <p className="dine-small">
        Joining gives you access to the table’s shared orders, bill and payments. This private installation
        does not send orders to Orchid Restaurant’s real kitchen.
      </p>
      {error && (
        <p className="dine-inline-error" role="alert">
          {error}
        </p>
      )}
      <button
        className="dine-primary dine-full"
        onClick={() => void (needsCode ? askForCode() : takeSeat())}
        disabled={joining || (sharedTable && !seatCheck.name.trim())}
      >
        {joining ? <LoaderCircle size={17} className="dine-spin" /> : <UtensilsCrossed size={17} />}
        {needsCode ? "Send me a code" : "Take a seat"}
      </button>
      <button className="dine-text-button" onClick={() => setTableOpen(false)}>
        Just browsing the menu
      </button>
    </Modal>
  );
}
