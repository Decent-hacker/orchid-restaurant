import type { Metadata } from "next";
import { StaffWorkspace } from "@/components/staff/StaffWorkspace";
import "./staff.css";
import "../booking.css";

export const metadata: Metadata = {
  title: "Staff workspace | Orchid Restaurant",
  robots: { index: false, follow: false },
};

export default function StaffPage() {
  return <StaffWorkspace />;
}
