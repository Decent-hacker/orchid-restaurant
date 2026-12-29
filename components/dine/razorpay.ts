export interface CheckoutSuccess {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}
interface CheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  theme: { color: string };
  handler: (success: CheckoutSuccess) => void;
  modal: { ondismiss: () => void };
}
interface Checkout {
  open(): void;
  on(event: "payment.failed", listener: (failure: { error?: { description?: string } }) => void): void;
}
type CheckoutConstructor = new (options: CheckoutOptions) => Checkout;
declare global {
  interface Window {
    Razorpay?: CheckoutConstructor;
  }
}

/** Loads the provider's checkout only when a guest chooses to pay online. */
export function loadRazorpay(): Promise<CheckoutConstructor> {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>("script[data-orchid-checkout]");
    const script = existing ?? document.createElement("script");
    const stopWaiting = () => {
      clearTimeout(timer);
      script.removeEventListener("load", onLoad);
      script.removeEventListener("error", onError);
    };
    const onLoad = () => {
      stopWaiting();
      if (window.Razorpay) resolve(window.Razorpay);
      else reject(Error("The payment window could not be loaded. Please try again or ask the team."));
    };
    const onError = () => {
      stopWaiting();
      script.remove();
      reject(
        Error("Could not connect to the payment provider. No payment has been confirmed. Please try again."),
      );
    };
    const timer = setTimeout(onError, 20_000);
    script.addEventListener("load", onLoad, { once: true });
    script.addEventListener("error", onError, { once: true });
    if (!existing) {
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.async = true;
      script.dataset.orchidCheckout = "true";
      document.head.appendChild(script);
    }
  });
}
