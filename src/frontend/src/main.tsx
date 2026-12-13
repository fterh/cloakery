import "@fontsource-variable/atkinson-hyperlegible-next";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import React from "react";
import ReactDom from "react-dom/client";
import App from "./App";
import "./styles/input.css";

const container = document.getElementById("root");
if (!container) throw new Error("Failed to find the root element");
const root = ReactDom.createRoot(container);

root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
