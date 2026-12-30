/**
 * Every sentence that says this is a private test copy, and what stands in its place once the restaurant has agreed in
 * writing to let guests use the site (GUEST_USE_APPROVED). The second set may only say what the site really does. It
 * must not promise anything that the restaurant has not confirmed. An empty text leaves its place on the page out.
 */
const TRIAL = {
  dineBanner: "PRIVATE EVALUATION · Menu reference prices. Orders reach this installation’s staff workspace, not Orchid Restaurant.",
  joining: "Joining gives you access to the table’s shared orders, bill and payments. This private installation does not send orders to Orchid Restaurant’s real kitchen.",
  points: "These evaluation points cannot be redeemed at Orchid Restaurant.",
  wifi: "The restaurant’s network details haven’t been configured for this installation.",
  gameCode: "Share this code with another table using this installation.",
  feedback: "Your feedback stays with this private installation.",
  checkout: "Orchid · private evaluation",
  faqOrdering:
    "Open the menu from your table's QR code, choose your dishes and send your order. Staff review it before it reaches the kitchen. Follow its status, request assistance and ask for the bill from your phone. This private installation is for evaluation and is not connected to Orchid's restaurant team.",
  faqDiet:
    "Vegetarian and non-vegetarian dishes appear in public listings. Speak to staff about allergies, cross-contamination and current opening hours. The evaluation menu, prices and allergen labels need restaurant approval before use.",
  dishes: "Explore our demonstration menu. Dishes, prices and availability need restaurant confirmation. Food photography is illustrative.",
  dining: "Private evaluation experience · orders stay within this installation.",
  interior: "Interior photographs published on Orchid’s public listings. Dates and current layout are not confirmed.",
  copyright: "Orchid Restaurant website concept",
  footer:
    "Private evaluation website. Not connected to restaurant operations. Contact details and interior photos are drawn from public listings. Food photos are illustrative real stock photography; menu details need restaurant approval.",
  staffBanner: "Private evaluation installation · Orders here do not reach Orchid Restaurant’s real kitchen.",
  staffKey: "Access is restricted. Ask the installation owner for a staff key.",
  tableCards: "These codes open this private evaluation site. They are not ready for use in the live restaurant.",
  receipt: "Private evaluation installation. Not a tax invoice.",
  privacyIntro:
    "This private evaluation website is not connected to Orchid Restaurant’s real staff or operations. Do not use it to place a real food order or assume a reservation has been made.",
  privacyData: "Data in this installation",
  privacyPayments:
    "Online payment is not configured. Cash and bank-transfer requests remain unpaid until an authorized evaluator verifies receipt. When configured, online payments use Razorpay and are confirmed only after server verification of capture. Card details are entered in the provider checkout, not stored by this app. Optional receipt email shares the supplied address and receipt with the configured email provider. A reservation request stores the name, mobile number, optional email and notes you enter, and staff of this installation can see them. To arrange a real reservation, call the restaurant directly.",
  privacyFood:
    "The menu, prices and allergen descriptions are illustrative and require restaurant verification. Stock food photographs do not represent dishes prepared at Orchid. Interior photographs come from the attributed public restaurant listings and do not guarantee the current layout. Always discuss allergies with the restaurant team.",
  privacyRecords:
    "Do not enter sensitive information in order notes or feedback. Operational records remain available to the installation administrator. Contact the person who shared this installation for data deletion. Maps, Instagram, Facebook and dining directories have their own privacy policies. No advertising or analytics trackers are installed by this app.",
};

export type Wording = typeof TRIAL;

const APPROVED: Wording = {
  dineBanner: "",
  joining: "Joining gives you access to the table’s shared orders, bill and payments.",
  points: "These points cannot be redeemed at Orchid Restaurant.",
  wifi: "The network details are not on this page.",
  gameCode: "Share this code with the other table.",
  feedback: "Your feedback stays private.",
  checkout: "Orchid Restaurant",
  faqOrdering:
    "Open the menu from your table's QR code, choose your dishes and send your order. Staff review it before it reaches the kitchen. Follow its status, request assistance and ask for the bill from your phone.",
  faqDiet: "The menu has vegetarian and non-vegetarian dishes. Speak to staff about allergies, cross-contamination and current opening hours.",
  dishes: "Food photography is illustrative.",
  dining: "",
  interior: "Interior photographs published on Orchid’s public listings.",
  copyright: "Orchid Restaurant",
  footer: "Interior photos are drawn from public listings. Food photos are illustrative.",
  staffBanner: "",
  staffKey: "Access is restricted. Ask the person who holds the main key for one of your own.",
  tableCards: "",
  receipt: "Not a tax invoice.",
  privacyIntro: "What this website stores when you order at your table, ask for a reservation or join the waitlist, and who can see it.",
  privacyData: "What this website stores",
  privacyPayments:
    "Cash and bank-transfer payments count as paid once a member of the team confirms them. Online payments, when offered, use Razorpay and are confirmed only after the provider reports the money. Card details are entered in the provider’s own window, not stored by this website. A receipt by email shares the address and the receipt with the email provider. A reservation request stores the name, mobile number, optional email and notes you enter, and the team can see them. A request is not a reservation until the restaurant confirms it.",
  privacyFood:
    "Stock food photographs do not represent dishes prepared at Orchid. Interior photographs come from the attributed public restaurant listings and do not guarantee the current layout. Always discuss allergies with the restaurant team.",
  privacyRecords:
    "Do not enter sensitive information in order notes or feedback. Speak to the restaurant to see, correct or delete what is stored about you. Maps, Instagram, Facebook and dining directories have their own privacy policies. No advertising or analytics trackers are installed by this website.",
};

export const wording = (approved: boolean): Wording => (approved ? APPROVED : TRIAL);
