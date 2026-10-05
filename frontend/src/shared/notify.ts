import { notifications } from "@mantine/notifications";
import { errorMessage } from "./format";

export function notifyError(e: unknown) {
  notifications.show({ color: "red", message: errorMessage(e) });
}
