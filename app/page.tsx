import { env } from "cloudflare:workers";
import { Home } from "@/components/home/Home";
import type { Settings } from "@/lib/server/context";
import { openToGuests } from "@/lib/server/security";
import "./home.css";
import "./booking.css";

export default function HomePage() {
  return <Home approved={openToGuests(env as Settings)} />;
}
