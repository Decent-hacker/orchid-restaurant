import { env } from "cloudflare:workers";
import type { Settings } from "@/lib/server/context";
import { guestDataDays } from "@/lib/server/features";
import { openToGuests } from "@/lib/server/security";
import { wording } from "@/lib/shared/wording";

/** Wording follows the reference. The reservation and staff sentences describe what this build stores and accepts. */
export default function PrivacyPage() {
  const words = wording(openToGuests(env as Settings));
  const days = guestDataDays(env as Settings);
  return (
    <main id="main" style={{ maxWidth: 780, margin: "70px auto", padding: "0 25px" }}>
      <a href="/">Orchid Restaurant</a>
      <h1 style={{ fontFamily: "Georgia,serif", fontSize: 48, marginTop: 35 }}>Privacy &amp; dining terms</h1>
      <p>{words.privacyIntro}</p>
      <h2>{words.privacyData}</h2>
      <p>
        Table identifiers, menu selections, service requests, game answers/scores, optional guest names, payment
        references/status and private feedback are stored in the application database. Random diner and reward-wallet
        credentials are stored in your browser. An invite can give other guests access to the shared orders and bill,
        but not your historical reward wallet. Staff access requires a server credential. Changes made by staff are
        stored with the name of the person who made them.
      </p>
      <p>
        When several guests share one table bill, your name and mobile number are stored to hold your place. The guest
        who opened the table sees your name, your orders and, while you wait to join, the last four digits of your
        number. The team sees your name and those digits. Other guests see only the dishes on the bill. When text
        messages are configured, your number is sent to the message provider to deliver a code.
      </p>
      <h2>Payments and reservations</h2>
      <p>{words.privacyPayments}</p>
      <h2>Food and allergy information</h2>
      <p>{words.privacyFood}</p>
      <h2>Data and external links</h2>
      {days !== null && (
        <p>
          {`Names, mobile numbers, email addresses and notes are removed ${days} days after a visit or booking. Bills, payments and ratings stay, without a name. An unpaid bill keeps its names until it is settled.`}
        </p>
      )}
      <p>{words.privacyRecords}</p>
      <p>Updated 29 December 2026.</p>
      <a href="/dine">Explore table dining</a>
    </main>
  );
}
