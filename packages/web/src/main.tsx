import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { registerServiceWorker } from "./register-sw.ts";

registerServiceWorker();

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(<App />);
}
