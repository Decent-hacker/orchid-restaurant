import { LoaderCircle } from "lucide-react";
import type { Dining } from "./useDining";

/** The name and mobile number part of the table dialog, only for shared tables. */
export function SeatCheck({ dining }: { dining: Dining }) {
  const { askForCode, joining, seatCheck, takeSeat } = dining;
  const { code, forgetPhone, fromDesk, known, name, phone, resendIn, sent, setCode, setName, setPhone, setSent } = seatCheck;
  return (
    <>
      <label className="dine-field">
        {"Your name "}
        <span>So your table knows who ordered what</span>
        <input maxLength={40} required value={name} onChange={(event) => setName(event.target.value)} autoComplete="given-name" />
      </label>
      {known ? (
        <p className="dine-small">
          {`Mobile number ending ${known.phoneEnd} is confirmed. `}
          <button type="button" className="dine-link" onClick={forgetPhone}>
            Use another number
          </button>
        </p>
      ) : sent ? (
        <>
          <label className="dine-field">
            {"Code "}
            <span>{sent.testCode ? "Test copy · no message was sent" : `Sent to ${phone}`}</span>
            <input
              required
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={12}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="6 digits"
            />
          </label>
          {sent.testCode && (
            <p className="dine-small" role="status">
              {"Text messages are not set up in this copy. Your code is "}
              <strong>{sent.testCode}</strong>.
            </p>
          )}
          <p className="dine-small">
            <button type="button" className="dine-link" disabled={joining || resendIn > 0} onClick={() => void askForCode()}>
              {resendIn > 0 ? `Send a new code in ${resendIn} s` : "Send a new code"}
            </button>
            {" · "}
            <button type="button" className="dine-link" onClick={() => setSent(null)}>
              Change the number
            </button>
          </p>
        </>
      ) : (
        <label className="dine-field">
          {"Mobile number "}
          <span>Other guests never see it</span>
          <input required type="tel" inputMode="tel" autoComplete="tel-national" maxLength={24} value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="10 digits" />
        </label>
      )}
      {fromDesk && !known && (
        <button type="button" className="dine-outline dine-full" disabled={joining} onClick={() => void takeSeat({ withoutPhone: true })}>
          Staff: seat this guest without a number
        </button>
      )}
    </>
  );
}

/** Shown while the host decides. The menu stays open behind it. */
export function WaitingForHost({ dining }: { dining: Dining }) {
  const { seatCheck, setTableOpen } = dining;
  return (
    <>
      <p role="status" className="dine-waiting">
        <LoaderCircle size={17} className="dine-spin" />
        {`Table ${seatCheck.waiting?.table} already has guests. The guest who opened it, or our team, can let you in.`}
      </p>
      <p className="dine-small">You can close this and choose your dishes. We will tell you when you are in.</p>
      <button className="dine-primary dine-full" onClick={() => setTableOpen(false)}>
        Look at the menu
      </button>
      <button className="dine-text-button" onClick={seatCheck.stopWaiting}>
        Stop waiting
      </button>
    </>
  );
}
