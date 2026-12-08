import { HashRouter } from "react-router-dom";
import { ThemeProvider } from "../lib/theme";
import { AuthProvider } from "../lib/auth/AuthProvider";
import { AppRoutes } from "./router";

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <HashRouter>
          <AppRoutes />
        </HashRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}
