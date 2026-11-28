"use client";
import { useSyncExternalStore } from "react";

const noop = () => () => {};

/** Pulsante «Condividi»: apre la condivisione del telefono (WhatsApp, Messaggi…). Non compare dove non è disponibile. */
export function ShareButton({ url, text, label }: { url: string; text: string; label: string }) {
  const can = useSyncExternalStore(noop, () => typeof navigator.share === "function", () => false);
  if (!can) return null;
  return (
    <button type="button" className="btn-primary px-3 py-2 text-sm"
      onClick={() => navigator.share({ title: "PongFu", text, url }).catch(() => {})}>{label}</button>
  );
}
