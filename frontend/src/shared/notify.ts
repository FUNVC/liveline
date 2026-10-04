import { notifications } from "@mantine/notifications";

export function notifyError(e: unknown) {
  notifications.show({ color: "red", message: e instanceof Error ? e.message : String(e) });
}
