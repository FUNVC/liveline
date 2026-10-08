import { NumberInput } from "@mantine/core";
import { useEffect, useState } from "react";

// 入力途中の値で編集が走らないよう、Enter かフォーカスを外したときに確定する
export function CommitNumber({
  value,
  onCommit,
  step,
  width = 100,
  label,
  suffix,
  decimalScale,
  disabled,
}: {
  value: number;
  onCommit: (value: number) => void;
  step?: number;
  width?: number;
  label?: string;
  suffix?: string;
  decimalScale?: number;
  disabled?: boolean;
}) {
  const [text, setText] = useState<number | string>(value);
  useEffect(() => setText(value), [value]);
  const finish = () => {
    if (typeof text === "number" && text !== value) onCommit(text);
    else setText(value);
  };
  return (
    <NumberInput
      size="xs"
      w={width}
      label={label}
      suffix={suffix}
      step={step}
      decimalScale={decimalScale}
      disabled={disabled}
      value={text}
      onChange={setText}
      onBlur={finish}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}
