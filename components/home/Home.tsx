"use client";

import { Camera, Clock, Flower2, MapPin, Menu, Minus, Phone, Plus, QrCode, Utensils, X } from "lucide-react";
import Link from "next/link";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { BookingDialog } from "./BookingDialog";

const MAPS_URL =
  "https://www.google.com/maps/search/?api=1&query=Orchid+Restaurant+Karma+Complex+Bihar+Sharif";
const FAQS = [
  [
    "Where can I find Orchid?",
    "You'll find Orchid Restaurant at Karma Complex, Ramchandrapur, Bihar Sharif, Bihar 803101. Public dining listings place it on the third floor. Use Directions or call before your visit.",
  ],
  [
    "Can I reserve a table or celebrate an occasion?",
    "Call +91 91288 18825 to ask about table availability, group dining or a birthday celebration. Reservations are confirmed directly by the restaurant; this website does not promise an available table.",
  ],
  [
    "How does table ordering work?",
    "Open the menu from your table's QR code, choose your dishes and send your order. Staff review it before it reaches the kitchen. Follow its status, request assistance and ask for the bill from your phone. This private installation is for evaluation and is not connected to Orchid's restaurant team.",
  ],
  [
    "What about dietary needs and opening hours?",
    "Vegetarian and non-vegetarian dishes appear in public listings. Speak to staff about allergies, cross-contamination and current opening hours. The evaluation menu, prices and allergen labels need restaurant approval before use.",
  ],
];
const FEATURED = [
  { img: "paneer", name: "From the tandoor", text: "A little char. A whole lot of flavour.", cat: "Starters" },
  { img: "biryani", name: "Comfort, by the spoon", text: "Fragrant rice. Familiar Indian favourites.", cat: "Biryani" },
  { img: "dessert", name: "A sweet little ending", text: "Because there’s always room for dessert.", cat: "Desserts" },
];

export function Home() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const menuToggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (bookingOpen) dialog.current?.showModal();
    else if (dialog.current?.open) dialog.current.close();
  }, [bookingOpen]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      menuToggle.current?.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);
  const openBooking = (event: MouseEvent<HTMLElement>) => {
    trigger.current = event.currentTarget;
    setBookingOpen(true);
  };
  return (
    <div className="orchid-home">
      <div className="home-announcement">
        {"A place for good food & a little togetherness. "}
        <span>RAMCHANDRAPUR, BIHAR SHARIF</span>
      </div>
      <header className="home-header">
        <Link prefetch={false} href="/" className="orchid-wordmark" aria-label="Orchid Restaurant home">
          <Flower2 strokeWidth={1.2} />
          <span>
            ORCHID<small>RESTAURANT</small>
          </span>
        </Link>
        <nav aria-label="Main navigation" className={menuOpen ? "home-nav is-open" : "home-nav"}>
          <a href="/dine" onClick={() => setMenuOpen(false)}>
            The menu
          </a>
          <button
            onClick={(event) => {
              setMenuOpen(false);
              openBooking(event);
            }}
          >
            Book a table
          </button>
          <a href="#story" onClick={() => setMenuOpen(false)}>
            Our table
          </a>
          <a href="#photos" onClick={() => setMenuOpen(false)}>
            Photos
          </a>
          <a href="#visit" onClick={() => setMenuOpen(false)}>
            Find us
          </a>
        </nav>
        <div className="header-actions">
          <button className="home-outline reserve-top" onClick={openBooking}>
            Book a table
          </button>
          <a className="home-solid" href="/dine">
            <QrCode size={17} />
            {" Dine with us"}
          </a>
          <button
            ref={menuToggle}
            aria-expanded={menuOpen}
            aria-label={menuOpen ? "Close navigation" : "Open navigation"}
            className="home-mobile-toggle"
            onClick={() => setMenuOpen(!menuOpen)}
          >
            {menuOpen ? <X /> : <Menu />}
          </button>
        </div>
      </header>
      <main id="main">
        <section className="home-hero" aria-labelledby="hero-heading">
          <div className="hero-kicker">
            <span>INDIAN ROOTS. SHARED MOMENTS.</span>
            <span>
              <MapPin size={14} />
              {" Bihar Sharif, Bihar"}
            </span>
          </div>
          <h1 id="hero-heading">
            Good food.
            <br />
            <span>
              {"Great "}
              <em>company.</em>
            </span>
          </h1>
          <div className="hero-bottom">
            <p>
              For the family catch-ups. The little celebrations.
              <br />
              And the meals that turn into memories.
            </p>
            <a className="hero-menu-link" href="/dine">
              {"A taste of Orchid "}
              <span>EXPLORE THE MENU</span>
            </a>
          </div>
          <div className="hero-photo">
            <img
              src="/images/chicken.jpg"
              alt="An inviting spread of Indian curry and fresh bread"
              fetchPriority="high"
            />
            <div className="hero-photo-tint" />
            <div className="hero-seal">
              <Flower2 strokeWidth={1} />
              <span>
                COME HUNGRY.
                <br />
                LEAVE HAPPY.
              </span>
            </div>
            <div className="photo-bottom">
              <span>
                Pull up a chair.
                <br />
                <i>There’s a place for you.</i>
              </span>
              <a href="/dine">Discover the menu</a>
            </div>
          </div>
          <div className="hero-caption">
            <span>FLAVOURS TO SHARE. OCCASIONS TO SAVOUR.</span>
            <span>Indian cuisine · Vegetarian &amp; non-vegetarian</span>
          </div>
        </section>
        <section className="home-story home-section" id="story">
          <div className="story-small">
            <Flower2 size={44} strokeWidth={1} />
            <span>WELCOME TO ORCHID</span>
          </div>
          <div>
            <h2>
              Some things are better
              <br />
              <em>around a table.</em>
            </h2>
            <div className="story-copy">
              <p>
                A familiar favourite, a dish you haven’t tried, a conversation that runs a little longer.
                That’s the kind of meal worth making time for.
              </p>
              <p>
                Discover Indian flavours at Orchid Restaurant in Ramchandrapur, Bihar Sharif. Bring your
                people. Make an occasion of the everyday.
              </p>
            </div>
            <button className="home-outline" onClick={openBooking}>
              Book a table
            </button>
          </div>
        </section>
        <section className="home-menu-section home-section" id="menu">
          <div className="section-top">
            <div>
              <span className="home-eyebrow">SOMETHING FOR EVERY CRAVING</span>
              <h2>
                Pass the plate.
                <br />
                <em>Find your favourite.</em>
              </h2>
            </div>
            <a className="home-outline" href="/dine">
              Explore the menu
            </a>
          </div>
          <div className="home-dishes">
            {FEATURED.map((entry) => (
              <a
                key={entry.img}
                className="home-dish"
                href={`/dine?category=${encodeURIComponent(entry.cat)}`}
              >
                <div className="dish-image">
                  <img
                    src={`/images/${entry.img}.jpg`}
                    alt={`${entry.name} — illustrative food photograph`}
                    loading="lazy"
                  />
                  <span>{entry.cat}</span>
                </div>
                <h3>{entry.name}</h3>
                <p>{entry.text}</p>
              </a>
            ))}
          </div>
          <p className="home-fineprint">
            Explore our demonstration menu. Dishes, prices and availability need restaurant confirmation. Food
            photography is illustrative.
          </p>
        </section>
        <section className="home-dining">
          <div className="dining-visual">
            <img
              src="/indian-feast.jpg"
              alt="Indian thali with warm bread, rice and vegetable curries"
              loading="lazy"
            />
            <div className="dining-note">
              <Utensils size={23} />
              <span>
                Less waiting.
                <br />
                <em>More enjoying.</em>
              </span>
            </div>
          </div>
          <div className="dining-copy">
            <span className="home-eyebrow">YOUR TABLE, AT YOUR FINGERTIPS</span>
            <h2>
              Settle in.
              <br />
              <em>
                We’ll take it
                <br />
                from here.
              </em>
            </h2>
            <p>
              Browse at your pace. Order from your phone. Need water or the bill? It’s all right there,
              without interrupting the conversation.
            </p>
            <div className="dining-pills">
              <span>Scan &amp; explore</span>
              <span>Order &amp; relax</span>
              <span>Split the bill</span>
            </div>
            <a className="home-solid" href="/dine">
              <QrCode size={18} />
              {" Explore table dining"}
            </a>
            <small>Private evaluation experience · orders stay within this installation.</small>
          </div>
        </section>
        <section id="photos" className="home-real-photos home-section">
          <div className="section-top">
            <div>
              <span className="home-eyebrow">A LOOK INSIDE ORCHID</span>
              <h2>
                Real tables.
                <br />
                <em>Real togetherness.</em>
              </h2>
            </div>
            <p>
              Interior photographs published on Orchid’s public listings. Dates and current layout are not
              confirmed.
            </p>
          </div>
          <div className="home-photo-gallery">
            <figure>
              <a
                href="https://www.zomato.com/it/bihar-sharif/orchid-restaurant-bihar-sharif-locality/reviews"
                target="_blank"
                rel="noreferrer"
              >
                <img
                  src="/images/orchid-dining.jpg"
                  alt="Orchid Restaurant dining room shown on its Zomato listing, with purple upholstered chairs and wooden tables"
                  loading="lazy"
                />
              </a>
              <figcaption>
                {"Orchid dining room · "}
                <a
                  href="https://www.zomato.com/it/bihar-sharif/orchid-restaurant-bihar-sharif-locality/reviews"
                  target="_blank"
                  rel="noreferrer"
                >
                  Photo source: Zomato listing
                </a>
              </figcaption>
            </figure>
            <figure>
              <a
                href="https://restaurant-guru.in/Orchid-Restaurant-Bihar-Sharif"
                target="_blank"
                rel="noreferrer"
              >
                <img
                  src="/images/orchid-interior.jpg"
                  alt="Interior photograph from Orchid Restaurant’s public Restaurant Guru listing"
                  loading="lazy"
                />
              </a>
              <figcaption>
                {"Public listing interior photo · "}
                <a
                  href="https://restaurant-guru.in/Orchid-Restaurant-Bihar-Sharif"
                  target="_blank"
                  rel="noreferrer"
                >
                  Photo source: Restaurant Guru
                </a>
              </figcaption>
            </figure>
          </div>
          <p className="home-fineprint">
            Food images elsewhere are real stock photographs used for serving inspiration. They are not
            photographs of Orchid’s own dishes.
          </p>
        </section>
        <section className="home-occasion home-section">
          <span className="home-eyebrow">MAKE A LITTLE ROOM FOR CELEBRATION</span>
          <h2>
            Big days. Small wins.
            <br />
            <em>Your kind of occasion.</em>
          </h2>
          <p>
            A birthday meal, a family get-together, or just because it’s Friday.
            <br />
            Call us to plan your table and check group availability.
          </p>
          <button onClick={openBooking} className="home-outline">
            Plan something special
          </button>
          <Flower2 className="occasion-flower" strokeWidth={0.55} />
        </section>
        <section className="home-visit home-section" id="visit">
          <div className="visit-heading">
            <span className="home-eyebrow">A LITTLE CLOSER THAN YOU THINK</span>
            <h2>
              See you
              <br />
              <em>at Orchid.</em>
            </h2>
            <a href={MAPS_URL} target="_blank" rel="noopener noreferrer" className="home-solid">
              <MapPin size={18} />
              {" Get directions"}
            </a>
          </div>
          <div className="visit-info">
            <div>
              <MapPin size={21} />
              <div>
                <h3>Find our table</h3>
                <p>
                  Karma Complex, Ramchandrapur
                  <br />
                  Bihar Sharif, Bihar 803101
                </p>
                <small>3rd floor, as listed on dining directories.</small>
              </div>
            </div>
            <div>
              <Phone size={21} />
              <div>
                <h3>Say hello</h3>
                <a href="tel:+919128818825">+91 91288 18825</a>
                <p>For reservations, group dining &amp; current availability.</p>
              </div>
            </div>
            <div>
              <Clock size={21} />
              <div>
                <h3>Before you come by</h3>
                <p>
                  Opening hours differ across public listings.
                  <br />
                  Give us a quick call to confirm today’s timings.
                </p>
              </div>
            </div>
          </div>
        </section>
        <section className="home-faq home-section">
          <div>
            <span className="home-eyebrow">GOOD TO KNOW</span>
            <h2>
              A few things
              <br />
              <em>before you visit.</em>
            </h2>
          </div>
          <div className="faq-list">
            {FAQS.map(([question, answer], index) => (
              <div key={question} className="faq-item">
                <h3>
                  <button
                    aria-expanded={openFaq === index}
                    aria-controls={`faq-${index}`}
                    onClick={() => setOpenFaq(openFaq === index ? null : index)}
                  >
                    {question}
                    {openFaq === index ? <Minus size={18} /> : <Plus size={18} />}
                  </button>
                </h3>
                <div id={`faq-${index}`} hidden={openFaq !== index}>
                  <p>{answer}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>
      <footer className="home-footer">
        <div className="footer-top">
          <Link prefetch={false} className="footer-wordmark" href="/">
            Orchid<span>RESTAURANT · BIHAR SHARIF</span>
          </Link>
          <div>
            <p>Good food brings us together.</p>
            <a
              href="https://www.instagram.com/orchidrestaurant_bsf/"
              target="_blank"
              rel="noopener noreferrer"
            >
              <Camera size={17} />
              {" Find Orchid on Instagram"}
            </a>
          </div>
        </div>
        <div className="footer-bottom">
          <span>
            {"© "}
            {new Date().getFullYear()}
            {" Orchid Restaurant website concept"}
          </span>
          <div>
            <a
              href="https://www.facebook.com/orchidrestaurantbiharsharif/"
              target="_blank"
              rel="noopener noreferrer"
            >
              Facebook
            </a>
            <a
              href="https://restaurant-guru.in/Orchid-Restaurant-Bihar-Sharif"
              target="_blank"
              rel="noopener noreferrer"
            >
              Public reviews
            </a>
            <a href="/privacy">Privacy &amp; dining terms</a>
            <a href="/staff">Staff workspace</a>
          </div>
        </div>
        <p className="evaluation-note">
          Private evaluation website. Not connected to restaurant operations. Contact details and interior
          photos are drawn from public listings. Food photos are illustrative real stock photography; menu
          details need restaurant approval.
        </p>
      </footer>
      <dialog
        aria-labelledby="booking-title"
        ref={dialog}
        className="visit-dialog"
        onCancel={() => setBookingOpen(false)}
        onClose={() => {
          setBookingOpen(false);
          trigger.current?.focus();
        }}
      >
        <button
          className="dialog-close"
          onClick={() => setBookingOpen(false)}
          aria-label="Close visit details"
        >
          <X />
        </button>
        {bookingOpen && <BookingDialog close={() => setBookingOpen(false)} />}
      </dialog>
    </div>
  );
}
