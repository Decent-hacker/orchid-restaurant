import { Coffee, Gamepad2, Gift, type LucideIcon, UtensilsCrossed, Wifi } from "lucide-react";
import type { Board, OrderStatus } from "@/lib/shared/types";

export const PAGE_SIZE = 24;
export const MAX_QUANTITY = 20;
export const ALL_DISHES = "All dishes";
export const ALL_SECTIONS = "All sections";
export const emptyBoard = (): Board => Array<null>(9).fill(null);

export const ORDER_STATUS: Record<OrderStatus, string> = {
  submitted: "Waiting for staff",
  cooking: "In the kitchen",
  ready: "Ready to serve",
  served: "At your table",
  cancelled: "Cancelled",
};

export type Tab = "menu" | "orders" | "service" | "bill";
export type Utility = "wifi" | "rewards" | "games" | "quiz" | "party";

export const UTILITIES: { id: Utility; icon: LucideIcon; label: string }[] = [
  { id: "wifi", icon: Wifi, label: "Wi-Fi" },
  { id: "rewards", icon: Gift, label: "Rewards" },
  { id: "games", icon: Gamepad2, label: "Table games" },
  { id: "quiz", icon: Coffee, label: "Spice Quiz" },
  { id: "party", icon: UtensilsCrossed, label: "Share a bill" },
];
