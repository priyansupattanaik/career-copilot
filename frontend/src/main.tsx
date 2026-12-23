import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/shared/lib/query-client";
import { App } from "./App";
import "@fontsource-variable/onest";
import "./globals.css";
import "./styles/total-rehaul.css";
import "./styles/workspace-redesign.css";
import { ThemeProvider } from "@/shared/theme";
import { installGlobalErrorHandlers } from "@/shared/lib/global-error-handlers";
import { initTelemetry } from "@/shared/lib/telemetry";
import { registerServiceWorker } from "@/shared/pwa/register-sw";

initTelemetry();
installGlobalErrorHandlers();
registerServiceWorker();

const root = document.getElementById("root");
if (!root) {
  throw new Error("Career Copilot root element #root was not found.");
}

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ThemeProvider>
          <App />
        </ThemeProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
