"use client";

import { useSyncExternalStore } from "react";

import { trackEcommerceEvent, type EcommerceItem } from "@/lib/analytics";

export type CartItem = {
  id: string;
  slug?: string;
  name: string;
  /** Product name and variant on their own, for analytics (`name` combines them for ovens). */
  productName?: string;
  variant?: string;
  desc: string;
  price: number;
  image: string;
  qty: number;
};

const CART_KEY = "brasa:cart";
const ORDER_KEY = "brasa:lastOrder";
const PROMO_KEY = "brasa:promo";
const UNTRACKED_ORDER_KEY = "brasa:untrackedOrder";

/** Intro promo codes → fractional discount off the subtotal. */
export const PROMO_CODES: Record<string, number> = { WELCOME5: 0.05, BRASA10: 0.1 };

export function getPromo(): { code: string; rate: number } | null {
  try {
    const code = localStorage.getItem(PROMO_KEY);
    if (code && PROMO_CODES[code] != null) return { code, rate: PROMO_CODES[code] };
    return null;
  } catch {
    return null;
  }
}

export function setPromo(code: string | null) {
  try {
    if (code) localStorage.setItem(PROMO_KEY, code);
    else localStorage.removeItem(PROMO_KEY);
  } catch {
    /* ignore */
  }
}

export const money = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** Parse a "From $2,450" / "$89" price string to a number. */
export const priceToNumber = (p: string) => parseFloat(p.replace(/[^0-9.]/g, "")) || 0;

// ---- external store (localStorage + in-tab pub/sub, hydration-safe) ----
const EMPTY: CartItem[] = [];
let cache: { raw: string | null; items: CartItem[] } = { raw: null, items: EMPTY };
const listeners = new Set<() => void>();

function readRaw(): string | null {
  try {
    return localStorage.getItem(CART_KEY);
  } catch {
    return null;
  }
}

function getSnapshot(): CartItem[] {
  const raw = readRaw();
  if (raw === cache.raw) return cache.items;
  let items: CartItem[] = [];
  try {
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) items = parsed.filter((i) => i && i.id);
  } catch {
    items = [];
  }
  cache = { raw, items };
  return items;
}

function getServerSnapshot(): CartItem[] {
  return EMPTY;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === CART_KEY) cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

function write(items: CartItem[]) {
  const raw = JSON.stringify(items);
  try {
    localStorage.setItem(CART_KEY, raw);
  } catch {
    /* storage unavailable — keep in-memory cache so the tab still works */
  }
  cache = { raw, items };
  listeners.forEach((l) => l());
}

/** Cart line → GA4 item. Uses the product slug as the ID so it matches view_item. */
export const toEcommerceItem = (i: CartItem): EcommerceItem => ({
  item_id: i.slug ?? i.id,
  item_name: i.productName ?? i.name,
  ...(i.variant && { item_variant: i.variant }),
  price: i.price,
  quantity: i.qty,
});

// ---- mutations ----
export function addToCart(item: Omit<CartItem, "qty"> & { qty?: number }) {
  const items = getSnapshot().slice();
  const idx = items.findIndex((i) => i.id === item.id);
  if (idx >= 0) items[idx] = { ...items[idx], qty: items[idx].qty + (item.qty ?? 1) };
  else items.push({ ...item, qty: item.qty ?? 1 });
  write(items);

  // Every add-to-cart button goes through here, so this covers all of them.
  const added = { ...item, qty: item.qty ?? 1 };
  trackEcommerceEvent("add_to_cart", [toEcommerceItem(added)], added.price * added.qty);
}

export function updateQty(id: string, qty: number) {
  write(getSnapshot().map((i) => (i.id === id ? { ...i, qty: Math.max(1, qty) } : i)));
}

export function removeFromCart(id: string) {
  write(getSnapshot().filter((i) => i.id !== id));
}

export function clearCart() {
  write([]);
}

// ---- hook ----
export function useCart() {
  const items = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
  const count = items.reduce((s, i) => s + i.qty, 0);
  return { items, subtotal, count };
}

// ---- quote request (for the confirmation page) ----
export type PlacedOrder = {
  orderNo: string;
  date: string;
  email: string;
  name: string;
  address: { line1: string; line2?: string; city: string; state: string; zip: string; country: string; phone?: string };
  promoCode?: string;
  items: CartItem[];
  subtotal: number;
  discount: number;
  total: number; // estimated subtotal after discount; shipping quoted separately
};

/** e.g. BRS-2026-4829173056 — 10 random digits, so repeats are vanishingly unlikely. */
export function generateOrderNo() {
  const year = new Date().getFullYear();
  const n = Math.floor(1e9 + Math.random() * 9e9);
  return `BRS-${year}-${n}`;
}

export function placeOrder(order: PlacedOrder) {
  try {
    localStorage.setItem(ORDER_KEY, JSON.stringify(order));
    localStorage.setItem(UNTRACKED_ORDER_KEY, order.orderNo);
  } catch {
    /* ignore */
  }
  setPromo(null);
  clearCart();
}

/**
 * Sends generate_lead for a just-submitted quote request, once (no payment is
 * taken at checkout, so this is a lead, not a purchase). The confirmation page
 * reads the last order from localStorage, so without the marker set by
 * placeOrder a refresh or later visit would count it again.
 */
export function trackLeadOnce(order: PlacedOrder) {
  try {
    if (localStorage.getItem(UNTRACKED_ORDER_KEY) !== order.orderNo) return;
    localStorage.removeItem(UNTRACKED_ORDER_KEY);
  } catch {
    return;
  }
  trackEcommerceEvent("generate_lead", order.items.map(toEcommerceItem), order.total, order.orderNo);
}

export function getLastOrder(): PlacedOrder | null {
  try {
    const raw = localStorage.getItem(ORDER_KEY);
    return raw ? (JSON.parse(raw) as PlacedOrder) : null;
  } catch {
    return null;
  }
}
