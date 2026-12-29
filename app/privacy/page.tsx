/** Wording follows the reference. The reservation and staff sentences describe what this build stores and accepts. */
export default function PrivacyPage() {
  return (
    <main id="main" style={{ maxWidth: 780, margin: "70px auto", padding: "0 25px" }}>
      <a href="/">Orchid Restaurant</a>
      <h1 style={{ fontFamily: "Georgia,serif", fontSize: 48, marginTop: 35 }}>Privacy &amp; dining terms</h1>
      <p>
        This private evaluation website is not connected to Orchid Restaurant’s real staff or operations. Do not use
        it to place a real food order or assume a reservation has been made.
      </p>
      <h2>Data in this installation</h2>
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
      <p>
        Online payment is not configured. Cash and bank-transfer requests remain unpaid until an authorized evaluator
        verifies receipt. When configured, online payments use Razorpay and are confirmed only after server
        verification of capture. Card details are entered in the provider checkout, not stored by this app. Optional
        receipt email shares the supplied address and receipt with the configured email provider. A reservation
        request stores the name, mobile number, optional email and notes you enter, and staff of this installation can
        see them. To arrange a real reservation, call the restaurant directly.
      </p>
      <h2>Food and allergy information</h2>
      <p>
        The menu, prices and allergen descriptions are illustrative and require restaurant verification. Stock food
        photographs do not represent dishes prepared at Orchid. Interior photographs come from the attributed public
        restaurant listings and do not guarantee the current layout. Always discuss allergies with the restaurant
        team.
      </p>
      <h2>Data and external links</h2>
      <p>
        Do not enter sensitive information in order notes or feedback. Operational records remain available to the
        installation administrator. Contact the person who shared this installation for data deletion. Maps,
        Instagram, Facebook and dining directories have their own privacy policies. No advertising or analytics
        trackers are installed by this app.
      </p>
      <p>Updated 29 December 2026.</p>
      <a href="/dine">Explore table dining</a>
    </main>
  );
}
