import { useRef, useState } from "react";

const RATES = [0.5, 0.75, 1, 1.25, 1.5];

export function Player({ src }: { src: string }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [rate, setRate] = useState(1);

  return (
    <div>
      <audio ref={ref} src={src} controls />
      <label>
        速度
        <select
          value={rate}
          onChange={(e) => {
            const next = Number(e.target.value);
            setRate(next);
            if (ref.current) ref.current.playbackRate = next;
          }}
        >
          {RATES.map((r) => (
            <option key={r} value={r}>
              {r}x
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
