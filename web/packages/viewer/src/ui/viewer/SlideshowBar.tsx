import { useEffect, useRef, useState } from 'react';
import { SlideshowOrder } from '../../kit/index.ts';
import { useApp } from '../AppContext.ts';
import { useObserved } from '../Observable.ts';
import { Button, IconButton } from '../theme/controls.tsx';

/** How long the bar stays after the pointer moved, and at first. */
const REST_MS = 2500;

/** A running slideshow's controls: there when the pointer moves, gone when it rests somewhere else. */
export function SlideshowBar() {
  const viewer = useObserved(useApp().app.viewer);
  const { slideshow } = viewer;
  const element = useRef<HTMLDivElement>(null);
  const [isShown, setShown] = useState(true);
  useEffect(() => {
    const viewer = element.current!.closest('.rbv-viewer')!;
    let timer: ReturnType<typeof setTimeout>;
    const show = () => {
      setShown(true);
      clearTimeout(timer);
      timer = setTimeout(() => element.current?.matches(':hover') || setShown(false), REST_MS);
    };
    show();
    viewer.addEventListener('pointermove', show);
    viewer.addEventListener('pointerdown', show);
    return () => {
      clearTimeout(timer);
      viewer.removeEventListener('pointermove', show);
      viewer.removeEventListener('pointerdown', show);
    };
  }, []);
  const { seconds, random, step, total } = slideshow;
  return (
    <div ref={element} className="rbv-tool-bar" role="toolbar" aria-label="Slideshow" data-shown={isShown} onMouseDown={(e) => e.preventDefault()}>
      <span className="rbv-label" style={{ fontVariantNumeric: 'tabular-nums' }}>{step} / {total}</span>
      <IconButton icon="minus" label="Shorter interval" disabled={seconds <= SlideshowOrder.minSeconds} onClick={() => (slideshow.seconds = seconds - 1)} />
      <span title="Seconds per photo" style={{ minWidth: 32, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>{seconds} s</span>
      <IconButton icon="plus" label="Longer interval" disabled={seconds >= SlideshowOrder.maxSeconds} onClick={() => (slideshow.seconds = seconds + 1)} />
      <Button
        primary={random} title={random ? 'Random order: switch to in order' : 'In order: switch to random'}
        onClick={() => (slideshow.random = !random)}
      >
        Random
      </Button>
      <Button title="Stop the slideshow (S or Esc)" onClick={() => viewer.toggleSlideshow()}>Stop</Button>
    </div>
  );
}
