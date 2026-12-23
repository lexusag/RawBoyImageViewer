import { expect, test } from 'vitest';
import { PhotoZoom } from '../../src/ui/viewer/PhotoZoom.ts';

test('the photo fits beside pinned panels, on whole device pixels, and stays fitted', () => {
  const zoom = new PhotoZoom();
  expect(zoom.frame).toBeNull();
  zoom.setPhoto({ width: 6000, height: 4000 });
  zoom.setArea({ x: 0, y: 0, width: 1001, height: 600 }, 1.5);
  expect(zoom.frame).toEqual({ x: 76, y: 0, width: 1350, height: 900 });
  zoom.setArea({ x: 300, y: 0, width: 700, height: 600 }, 1.5);
  expect(zoom.frame).toEqual({ x: 450, y: 100, width: 1050, height: 700 });
  expect(zoom.isFit).toBe(true);
});

test('a better picture of the same photo keeps what is on screen, another photo starts at fit', () => {
  const zoom = new PhotoZoom();
  zoom.setArea({ x: 0, y: 0, width: 1000, height: 800 }, 1);
  zoom.setPhoto({ width: 3000, height: 2000 });
  zoom.toOneToOne({ x: 100, y: 200 });
  const before = zoom.frame!;
  zoom.setPhoto({ width: 6000, height: 4000 }, undefined, true);
  expect(zoom.frame).toEqual(before);
  expect(zoom.devicePixels).toBeCloseTo(0.5);
  zoom.setPhoto({ width: 6000, height: 4000 });
  expect(zoom.isFit).toBe(true);
});

test('says how far in it is: the crop is what fits', () => {
  const labels: string[] = [];
  const zoom = new PhotoZoom();
  zoom.onLabel = (label) => labels.push(label);
  zoom.setArea({ x: 0, y: 0, width: 1000, height: 1000 }, 2);
  zoom.setPhoto({ width: 8000, height: 4000 }, { left: 0.5, top: 0, right: 1, bottom: 1 });
  expect(zoom.frame).toEqual({ x: 0, y: 0, width: 2000, height: 2000 });
  zoom.toggle();
  zoom.by(1.25);
  zoom.toggle();
  expect(labels).toEqual(['100%', '125%', 'Fit']);
});
