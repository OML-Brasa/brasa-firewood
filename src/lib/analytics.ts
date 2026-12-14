/**
 * GA4 ecommerce events, pushed to the Google Tag Manager data layer (the GTM
 * container is loaded in the root layout). Pushes made before GTM finishes
 * loading are queued and processed once it does.
 */
export type EcommerceEvent = "view_item" | "add_to_cart" | "begin_checkout" | "generate_lead";

export type EcommerceItem = {
  item_id: string;
  item_name: string;
  item_variant?: string;
  price: number;
  quantity: number;
};

declare global {
  interface Window {
    dataLayer?: object[];
  }
}

export const trackEcommerceEvent = (
  eventName: EcommerceEvent,
  items: EcommerceItem[],
  value: number,
  transactionId?: string
) => {
  if (typeof window === "undefined") return;
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ ecommerce: null }); // Clear previous ecommerce object
  window.dataLayer.push({
    event: eventName,
    ecommerce: {
      currency: "USD",
      value: Math.round(value * 100) / 100, // promo discounts can leave float noise
      ...(transactionId && { transaction_id: transactionId }),
      items,
    },
  });
};
