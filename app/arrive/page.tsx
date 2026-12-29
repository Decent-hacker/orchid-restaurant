import type { Metadata } from "next";
import { ArrivalPage } from "@/components/guest/ArrivalPage";
import "../home.css";
import "../booking.css";

export const metadata: Metadata = {
  title: "Check in | Orchid Restaurant",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <ArrivalPage />;
}
