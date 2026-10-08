import { Alert, Button, Stack, Text } from "@mantine/core";
import { Component, type ReactNode } from "react";
import { errorMessage } from "./format";

type Props = {
  children: ReactNode;
  // 落ちたときの表示に出す、場所の名前
  label: string;
  // 落ちたときも、エラーの表示と一緒に出しておくもの（再生の操作など）
  keep?: ReactNode;
  // 変わったら、エラーを消して表示し直す（ページの移動など）
  resetKey?: unknown;
};

/**
 * 描画中の例外を、この範囲だけに閉じ込める。外側（ヘッダーの「再生中」や再生の操作）は表示されたまま残る。
 * 再生は engine のモジュールで動いているので、ここで落ちても止まらない
 */
export class ErrorBoundary extends Component<Props, { error: unknown }> {
  state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error !== null && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    if (this.state.error === null) return this.props.children;
    return (
      <Stack gap="xs" p="xs">
        {this.props.keep}
        <Alert color="red" title={`${this.props.label}を表示できません`}>
          <Text size="sm">{errorMessage(this.state.error)}</Text>
          <Button size="xs" variant="light" mt="xs" onClick={() => this.setState({ error: null })}>
            表示し直す
          </Button>
        </Alert>
      </Stack>
    );
  }
}
