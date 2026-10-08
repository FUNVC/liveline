import { Button, Group, Modal, Text } from "@mantine/core";
import { useState } from "react";

// 確認ダイアログ。開いている間もほかの処理（再生）は止まらない（window.confirm は画面の処理を止めてしまう）
export function useConfirm() {
  const [pending, setPending] = useState<{ message: string; run: () => void } | null>(null);
  const close = () => setPending(null);
  const element = (
    <Modal opened={pending !== null} onClose={close} title="確認" centered>
      <Text size="sm">{pending?.message}</Text>
      <Group justify="flex-end" mt="md">
        <Button variant="default" onClick={close}>
          キャンセル
        </Button>
        <Button
          onClick={() => {
            pending?.run();
            close();
          }}
        >
          実行する
        </Button>
      </Group>
    </Modal>
  );
  return { confirm: (message: string, run: () => void) => setPending({ message, run }), element };
}
