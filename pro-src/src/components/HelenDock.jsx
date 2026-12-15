import React from "react";
import { useNavigate } from "react-router-dom";
import { HELEN_DID_PRETTY, isDockPinned, isHelenEnabled } from "../lib/helen.js";

export default function HelenDock() {
  const nav = useNavigate();
  if (!isHelenEnabled() || !isDockPinned()) return null;
  return (
    <button
      type="button"
      onClick={() => nav("/helen")}
      className="fixed z-40 right-3 bottom-24 lg:bottom-6 rounded-2xl bg-brand text-white shadow-lg px-4 py-3 text-sm font-bold"
      aria-label="Open Helen"
    >
      Helen · {HELEN_DID_PRETTY}
    </button>
  );
}
