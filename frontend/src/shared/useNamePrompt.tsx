import { Button, Group, Modal, TextInput } from "@mantine/core";
import { useState } from "react";

// 名前の入力ダイアログ。デスクトップ版（Electron）では window.prompt が使えないので、Modal で代わりにする
export function useNamePrompt() {
  const [pending, setPending] = useState<{ label: string; run: (name: string) => void } | null>(null);
  const [name, setName] = useState("");
  const close = () => setPending(null);
  const submit = () => {
    const value = name.trim();
    if (!value) return;
    pending?.run(value);
    close();
  };
  const element = (
    <Modal opened={pending !== null} onClose={close} title={pending?.label} centered>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <TextInput data-autofocus value={name} onChange={(e) => setName(e.currentTarget.value)} />
        <Group justify="flex-end" mt="md">
          <Button variant="default" onClick={close}>
            キャンセル
          </Button>
          <Button type="submit" disabled={!name.trim()}>
            作成
          </Button>
        </Group>
      </form>
    </Modal>
  );
  return {
    promptName: (label: string, run: (name: string) => void) => {
      setName("");
      setPending({ label, run });
    },
    element,
  };
}
