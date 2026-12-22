import { expect, test } from 'vitest';
import { DevelopEdits, DevelopGeometry, Orientation, XmpSidecar } from '../../src/kit/index.ts';

const edits = (values: string) => `{"format":"rawboy-edit","version":1,"values":{${values}}}`;
const { none } = DevelopGeometry;

test('geometry round trips and keeps other edits', () => {
  const rawboy = edits('"exposure":0.7,"rotation":1');
  const before = DevelopEdits.geometry(rawboy)!;
  expect(before).toEqual({ ...none, rotation: 1 });
  expect(DevelopGeometry.orientation(before)).toEqual(Orientation.clockwise);
  const crop = { left: 0.1, top: 0, right: 0.9, bottom: 0.8 };
  const out = DevelopEdits.write(rawboy, { ...before, crop })!;
  const { values } = JSON.parse(out);
  expect(values.exposure).toBe(0.7);
  expect(values.cropLeft).toBe(0.1);
  expect(values.cropTop).toBeUndefined();
  expect(DevelopEdits.geometry(out)?.crop).toEqual(crop);
  expect(out).toContain('"cropLeft":0.1,');
  expect(out).not.toContain('0000000');
});

test('an extended canvas survives a write', () => {
  for (const crop of ['"cropLeft":-0.1,"cropRight":0.8', '"cropLeft":-0.1,"cropTop":-0.2,"cropRight":1.1,"cropBottom":1.2']) {
    const json = edits(`"exposure":0.7,${crop}`);
    expect(DevelopEdits.write(json, DevelopEdits.geometry(json)!)).toBe(json);
  }
});

test('no edits left means no JSON', () => {
  expect(DevelopEdits.write(null, none)).toBeNull();
  expect(DevelopEdits.write(edits('"rotation":2'), none)).toBeNull();
  expect(DevelopEdits.geometry('{"format":"other"}')).toBeNull();
  expect(['', 'null', '[]', '{"format":'].map(DevelopEdits.geometry)).toEqual([null, null, null, null]);
});

test('a vertical flip is a mirror and a half turn', () => {
  expect(DevelopEdits.geometry(edits('"flipVertical":true'))).toEqual({ ...none, mirrored: true, rotation: 2 });
  expect(DevelopEdits.geometry(edits('"straighten":1.5'))?.isStraightened).toBe(true);
});

test('the sidecar keeps the JSON escaped', () => {
  const json = edits('"name":"a<b & \\"c\\""');
  const text = XmpSidecar.writeDevelop(null, json);
  expect(text).not.toContain('a<b');
  expect(XmpSidecar.readDevelop(text)).toBe(json);
  expect(XmpSidecar.readDevelop(XmpSidecar.writeDevelop(text, null))).toBeNull();
});

test('first edits, and edits that cannot be edited in place', () => {
  const turned = { ...none, rotation: 3, crop: { left: 0.1 + 0.2, top: 0, right: 1, bottom: 0.65 } };
  const first = edits('"rotation":3,"cropLeft":0.3,"cropBottom":0.65');
  expect(DevelopEdits.write(null, turned)).toBe(first);
  expect(DevelopEdits.write('not JSON', turned)).toBe(first);
  expect(DevelopEdits.write('{"format":"rawboy-edit"}', turned)).toBe(first);
});

test('members are changed in the text, wherever they stand', () => {
  const write = (values: string, rotation: number) => DevelopEdits.write(edits(values), { ...none, rotation });
  expect(write('"rotation":1,"a":1', 0)).toBe(edits('"a":1'));
  expect(write('"a":1,"rotation":1,"b":2', 0)).toBe(edits('"a":1,"b":2'));
  expect(write('"a":1,"rotation":1', 0)).toBe(edits('"a":1'));
  expect(write('"a":1', 2)).toBe(edits('"a":1,"rotation":2'));
  expect(write('', 2)).toBe(edits('"rotation":2'));
  // The same number written another way is left alone.
  expect(write('"rotation": 2.0', 2)).toBe(edits('"rotation": 2.0'));
  // Only the member of `values` itself, not a namesake inside a mask or a string.
  expect(write('"masks":[{"rotation":1}],"name":"\\"rotation\\":1, }"', 2))
    .toBe(edits('"masks":[{"rotation":1}],"name":"\\"rotation\\":1, }","rotation":2'));
});
