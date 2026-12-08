import { HashRouter } from "react-router-dom";
import { ThemeProvider } from "../lib/theme";
import { AppRoutes } from "./router";

export function App() {
  return (
    <ThemeProvider>
      <HashRouter>
        <AppRoutes />
      </HashRouter>
    </ThemeProvider>
  );
}
