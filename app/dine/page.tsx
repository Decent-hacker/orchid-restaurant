import type { Metadata } from "next";
import { DineExperience } from "@/components/dine/DineExperience";
import "./dine.css";

export const metadata: Metadata = {
  title: "Your table · Orchid Restaurant",
  description: "Explore the menu, order at your table, and make yourself at home.",
};

export default function DinePage() {
  return <DineExperience />;
}
