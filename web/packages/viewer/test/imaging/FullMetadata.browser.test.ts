// In a browser, whose DOMParser reads the XMP.
import { expect, test } from 'vitest';
import { FullMetadata, type MetadataGroup } from '../../src/imaging/index.ts';
import { BytesSource } from '../../src/kit/index.ts';
import { exifSegment, exifTiff, jpegOf, xmpSegment } from './photoFiles.ts';

test('names in words', () => {
  expect(['ExposureTime', 'ISOSpeedRatings', 'FNumber', '1234', 'rawboy:Develop'].map(FullMetadata.humanise))
    .toEqual(['Exposure Time', 'ISO Speed Ratings', 'F Number', 'Tag 1234', 'rawboy:Develop']);
});

const XMP = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/"
  xmlns:rawboy="https://rawboy.app/ns/1.0/" xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/" xmlns:stEvt="http://ns.adobe.com/xap/1.0/sType/ResourceEvent#"
  xmp:Rating="4">
  <rawboy:Pick>1</rawboy:Pick>
  <dc:subject><rdf:Bag><rdf:li>sea</rdf:li><rdf:li>rocks &amp; sand</rdf:li></rdf:Bag></dc:subject>
  <xmpMM:History><rdf:Seq><rdf:li stEvt:action="saved" stEvt:when="2026"/><rdf:li stEvt:action="derived"/></rdf:Seq></xmpMM:History>
</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

const entries = (groups: readonly MetadataGroup[], name: string) =>
  Object.fromEntries(groups.find((g) => g.name === name)?.entries.map((e) => [e.name, e.value]) ?? []);

test('groups in order, every value as text', async () => {
  const exif = exifTiff(
    { 0x010e: '  merged 8 frames\n', 0x010f: 'Google', 0xc614: 'Pixel 9 Pro', 0xabcd: [7] },
    {
      0x829a: { fractions: [[1, 250]] }, 0x829d: { fractions: [[28, 10]] }, 0x9000: new Uint8Array([48, 50, 51, 50]),
      0x927c: new Uint8Array(2048), 0x9286: new TextEncoder().encode('ASCII\0\0\0hello'), 0x9214: Array.from({ length: 60 }, (_, i) => i),
    },
    { 1: 'N' },
  );
  const groups = await FullMetadata.read(new BytesSource(jpegOf(exifSegment(exif), xmpSegment(XMP))), false);
  expect(groups.map((g) => g.name)).toEqual(['Image', 'TIFF', 'EXIF', 'GPS', 'DNG', 'XMP']);
  expect(entries(groups, 'Image')).toEqual({ Depth: '8' });
  expect(entries(groups, 'TIFF')).toEqual({ 'Image Description': 'merged 8 frames', Make: 'Google', 'Tag 43981': '7' });
  expect(entries(groups, 'EXIF')).toMatchObject({
    'Exposure Time': '0.004', 'F Number': '2.8', 'Exif Version': '0232', 'Maker Note': '2 KB of binary data', 'User Comment': 'hello',
  });
  expect(entries(groups, 'EXIF')['Subject Area']).toMatch(/^0, 1, 2, .*, 47, … \(60 values\)$/);
  expect(entries(groups, 'DNG')).toEqual({ 'Unique Camera Model': 'Pixel 9 Pro' });
  expect(entries(groups, 'XMP')).toEqual({
    'dc:subject': 'sea, rocks & sand', 'rawboy:Pick': '1', 'xmp:Rating': '4', 'xmpMM:History/stEvt:action': 'saved, derived',
    'xmpMM:History/stEvt:when': '2026',
  });
});

test('damaged XMP is left out', async () => {
  expect(await FullMetadata.read(new BytesSource(jpegOf(xmpSegment('<x:xmpmeta><rdf:RDF'))), false)).toEqual([{ name: 'Image', entries: [{ name: 'Depth', value: '8' }] }]);
});

test('the search looks at names and values', () => {
  const groups = [
    { name: 'TIFF', entries: [{ name: 'Make', value: 'Google' }] },
    { name: 'EXIF', entries: [{ name: 'F Number', value: '2.8' }, { name: 'ISO', value: '100' }, { name: 'Artist', value: 'Zoë' }] },
  ];
  expect(FullMetadata.filter(groups, ' ')).toBe(groups);
  expect(FullMetadata.filter(groups, 'goog').map((g) => g.name)).toEqual(['TIFF']);
  expect(FullMetadata.filter(groups, 'iso')[0].entries.length).toBe(1);
  expect(FullMetadata.filter(groups, 'exif')[0].entries.length).toBe(3);
  expect(FullMetadata.filter(groups, 'zoe')[0].entries.length).toBe(1);
  expect(FullMetadata.filter(groups, 'zzz')).toEqual([]);
  expect(FullMetadata.text(groups)).toBe('TIFF\nMake: Google\n\nEXIF\nF Number: 2.8\nISO: 100\nArtist: Zoë');
});
