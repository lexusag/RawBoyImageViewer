import { useEffect, useState, type CSSProperties } from 'react';

/** A note over a photo; [id] is another one for each, so that the same words can come again. */
export interface Flash {
  readonly id: number;
  readonly text: string;
}

/** Shows [flash] for as long as it takes to read. */
export function FlashPill({ flash: { id, text }, style }: { flash: Flash; style: CSSProperties }) {
  const [gone, setGone] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setGone(id), 900 + text.length * 30);
    return () => clearTimeout(timer);
  }, [id, text]);
  return <div className="rbv-pill" role="status" data-shown={text !== '' && gone !== id} style={style}>{text}</div>;
}
