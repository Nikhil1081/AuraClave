import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { AuthProvider } from "./contexts/AuthContext";
import { WorkspaceProvider } from "./contexts/WorkspaceContext";
import { ThemeProvider } from "./contexts/ThemeContext";
import { LanguageProvider } from "./contexts/LanguageContext";

// tokens.css holds every brand colour and both themes, so it comes first.
// index.css carries the marketing, auth and meeting-room styles; the two files
// after it are the 2.0 design system and application shell.
import "./styles/tokens.css";
import "./index.css";
import "./styles/design-system.css";
import "./styles/app-shell.css";
import "./styles/phone.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <WorkspaceProvider>
            <LanguageProvider>
              <App />
            </LanguageProvider>
          </WorkspaceProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  </React.StrictMode>
);
