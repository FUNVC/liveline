import "@mantine/core/styles.css";
import "@mantine/notifications/styles.css";
import { MantineProvider } from "@mantine/core";
import { Notifications, notifications } from "@mantine/notifications";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import "./index.css";
import { App } from "./App";

window.desktop?.onServerRestart(() =>
  notifications.show({
    color: "red",
    title: "サーバーが停止しました",
    message: "自動で起動し直しています。停止中の保存や読み込みは失敗しているので、必要ならやり直してください",
    autoClose: false,
  }),
);

createRoot(document.getElementById("root")!).render(
  <MantineProvider defaultColorScheme="dark">
    <Notifications position="top-right" />
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </MantineProvider>,
);
