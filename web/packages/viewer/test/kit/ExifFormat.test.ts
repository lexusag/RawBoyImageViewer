import { expect, test } from 'vitest';
import { ExifFormat } from '../../src/kit/index.ts';

test('shutter', () => {
  expect([1 / 240, 0.125, 2, 1.3, 0.4, 1 / 3, 0].map(ExifFormat.shutter)).toEqual(['1/240 s', '1/8 s', '2 s', '1.3 s', '0.4 s', '1/3 s', null]);
});

test('aperture, ISO, bias', () => {
  expect([2.8, 11, 0].map(ExifFormat.aperture)).toEqual(['f/2.8', 'f/11', null]);
  expect(ExifFormat.iso(100)).toBe('ISO 100');
  expect([0, 1 / 3, -1.7, -0.01].map(ExifFormat.bias)).toEqual(['0 EV', '+0.3 EV', '−1.7 EV', '0 EV']);
});

test('focal length', () => {
  expect(ExifFormat.focalLength(63, 50)).toBe('63 mm (50 mm in 35 mm terms)');
  expect(ExifFormat.focalLength(50, 50)).toBe('50 mm');
  expect(ExifFormat.focalLength(null, 50)).toBeNull();
});

test('codes', () => {
  expect(ExifFormat.program(3)).toBe('Aperture priority');
  expect(ExifFormat.program(0)).toBeNull();
  expect(ExifFormat.metering(5)).toBe('Multi-segment');
  expect([0x10, 0x19, 0].map(ExifFormat.flash)).toEqual(['Off', 'Fired (auto)', 'Did not fire']);
  expect(ExifFormat.whiteBalance(0)).toBe('Auto');
});

test('camera', () => {
  expect(ExifFormat.camera('FUJIFILM', 'GFX 50R')).toBe('FUJIFILM GFX 50R');
  expect(ExifFormat.camera('Canon', 'Canon EOS R5')).toBe('Canon EOS R5');
  expect(ExifFormat.camera('Google', 'Pixel 9 Pro')).toBe('Google Pixel 9 Pro');
  expect(ExifFormat.camera('NIKON CORPORATION', 'NIKON Z 6')).toBe('NIKON Z 6');
  expect(ExifFormat.camera(null, null)).toBeNull();
  expect(ExifFormat.camera(' Canon ', '')).toBe('Canon');
});

test('coordinates', () => {
  expect(ExifFormat.coordinates({ latitude: 50.45012, latitudeRef: 'N', longitude: 30.52341, longitudeRef: 'E' }))
    .toBe('50.4501° N, 30.5234° E');
  expect(ExifFormat.coordinates({ latitude: -33.8688, longitude: -70.6 })).toBe('33.8688° S, 70.6000° W');
});

test('dates', () => {
  expect(ExifFormat.date('2026:03:01 12:23:15')).toEqual(new Date(2026, 2, 1, 12, 23, 15));
  expect(['0000:00:00 00:00:00', '2026:02:31 12:00:00', '2026:03:01 25:00:00', null].map(ExifFormat.date)).toEqual([null, null, null, null]);
});
