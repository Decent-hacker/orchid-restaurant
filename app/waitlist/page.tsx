import { env } from "cloudflare:workers";
import type { Metadata } from "next";
import { WaitlistPage } from "@/components/guest/WaitlistPage";
import type { Settings } from "@/lib/server/context";
import { challengeKey, formsOpen } from "@/lib/server/integrations";
import "../home.css";
import "../booking.css";

export const metadata: Metadata = {
  title: "Waitlist | Orchid Restaurant",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <WaitlistPage siteKey={challengeKey(env as Settings)} open={formsOpen(env as Settings)} />;
}
