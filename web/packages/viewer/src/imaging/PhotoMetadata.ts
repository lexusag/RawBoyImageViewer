import { ExifFormat, ifdNumbers, ifdValue, type ByteSource, type Ifd } from '../kit/index.ts';
import { readHeaders, textOf } from './PhotoHeaders.ts';

/** What the details panel shows about a photo; null what the file doesn't say. */
export interface PhotoMetadata {
  readonly camera: string | null;
  readonly lens: string | null;
  readonly taken: Date | null;
  readonly shutter: string | null;
  readonly aperture: string | null;
  readonly iso: string | null;
  readonly bias: string | null;
  readonly focalLength: string | null;
  readonly program: string | null;
  readonly metering: string | null;
  readonly flash: string | null;
  readonly whiteBalance: string | null;
  readonly colourProfile: string | null;
  readonly bitDepth: number | null;
  readonly coordinates: string | null;
  /** For opening a map: south and west are negative. */
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly altitude: string | null;
  readonly software: string | null;
  readonly artist: string | null;
  readonly copyright: string | null;
  readonly serialNumber: string | null;
}

/** Tags in IFD0. */
const TIFF = { make: 0x010f, model: 0x0110, software: 0x0131, date: 0x0132, artist: 0x013b, copyright: 0x8298, cameraSerial: 0xc62f };

const EXIF = {
  exposureTime: 0x829a, fNumber: 0x829d, program: 0x8822, iso: 0x8827, recommendedExposure: 0x8832, taken: 0x9003, bias: 0x9204,
  metering: 0x9207, flash: 0x9209, focalLength: 0x920a, colourSpace: 0xa001, whiteBalance: 0xa403, equivalent35: 0xa405,
  bodySerial: 0xa431, lensMake: 0xa433, lensModel: 0xa434,
};

const GPS = { latitudeRef: 1, latitude: 2, longitudeRef: 3, longitude: 4, altitudeRef: 5, altitude: 6 };

/** EXIF's SHORT holds no larger ISO: this one means "look at the other tag". */
const ISO_OVERFLOW = 65535;

export const PhotoMetadata = {
  /** The metadata of [source], read from its headers without decoding anything; [isRaw] by the file's name. */
  async read(source: ByteSource, isRaw: boolean): Promise<PhotoMetadata> {
    const headers = await readHeaders(source, isRaw);
    const ifd0 = tagsOf(source, headers.ifd0);
    const own = tagsOf(source, headers.exif);
    // Some raws (Android's DNGs) keep what belongs into the EXIF IFD in IFD0.
    const exif: Tags = {
      text: async (tag) => (await own.text(tag)) ?? ifd0.text(tag),
      numbers: async (tag) => (await own.numbers(tag)) ?? ifd0.numbers(tag),
    };
    const number = async (tag: number) => (await exif.numbers(tag))?.[0] ?? null;
    const as = async <T>(tag: number, format: (value: number) => T) => {
      const value = await number(tag);
      return value === null ? null : format(value);
    };

    const iso = (await number(EXIF.iso)) ?? 0;
    return {
      camera: ExifFormat.camera(await ifd0.text(TIFF.make), await ifd0.text(TIFF.model)),
      lens: lensName(await exif.text(EXIF.lensMake), await exif.text(EXIF.lensModel)),
      taken: ExifFormat.date((await exif.text(EXIF.taken)) ?? (await ifd0.text(TIFF.date))),
      shutter: await as(EXIF.exposureTime, ExifFormat.shutter),
      aperture: await as(EXIF.fNumber, ExifFormat.aperture),
      iso: iso === ISO_OVERFLOW ? await as(EXIF.recommendedExposure, ExifFormat.iso) : ExifFormat.iso(iso),
      bias: await as(EXIF.bias, ExifFormat.bias),
      focalLength: ExifFormat.focalLength(await number(EXIF.focalLength), await number(EXIF.equivalent35)),
      program: await as(EXIF.program, ExifFormat.program),
      metering: await as(EXIF.metering, ExifFormat.metering),
      flash: await as(EXIF.flash, ExifFormat.flash),
      whiteBalance: await as(EXIF.whiteBalance, ExifFormat.whiteBalance),
      colourProfile: headers.profile ?? (!isRaw && (await number(EXIF.colourSpace)) === 1 ? 'sRGB IEC61966-2.1' : null),
      bitDepth: headers.depth,
      ...(await place(tagsOf(source, await headers.gps()))),
      software: await ifd0.text(TIFF.software),
      artist: await ifd0.text(TIFF.artist),
      copyright: await ifd0.text(TIFF.copyright),
      serialNumber: (await exif.text(EXIF.bodySerial)) ?? (await ifd0.text(TIFF.cameraSerial)),
    };
  },

  /** "1/240 s  ·  f/2.8  ·  ISO 100", from what is known. */
  exposureSummary({ shutter, aperture, iso }: PhotoMetadata): string | null {
    return [shutter, aperture, iso].filter(Boolean).join('  ·  ') || null;
  },
};

interface Tags {
  text(tag: number): Promise<string | null>;
  /** Null when there is none, or not a number (0/0 is how cameras say "unknown"). */
  numbers(tag: number): Promise<number[] | null>;
}

function tagsOf(source: ByteSource, ifd: Ifd | null): Tags {
  return {
    async text(tag) {
      const value = await ifdValue(source, ifd, tag);
      return value && [2, 7].includes(value.type) ? textOf(value.bytes) : null;
    },
    async numbers(tag) {
      const value = await ifdValue(source, ifd, tag);
      const numbers = value && ifd ? ifdNumbers(value, ifd.le) : [];
      return numbers.length > 0 && numbers.every(Number.isFinite) ? numbers : null;
    },
  };
}

/** The lens with its maker in front, unless its name begins with it. Sony writes "----" for one that says nothing. */
function lensName(make: string | null, model: string | null): string | null {
  if (model && /^-+$/.test(model)) return null;
  return make && model && !model.toLowerCase().startsWith(make.toLowerCase()) ? `${make} ${model}` : model;
}

/** Where the photo was taken; nothing of it unless both coordinates are there. */
async function place(gps: Tags): Promise<Pick<PhotoMetadata, 'coordinates' | 'latitude' | 'longitude' | 'altitude'>> {
  const latitude = degrees(await gps.numbers(GPS.latitude));
  const longitude = degrees(await gps.numbers(GPS.longitude));
  if (latitude === null || longitude === null) return { coordinates: null, latitude: null, longitude: null, altitude: null };
  const latitudeRef = await gps.text(GPS.latitudeRef);
  const longitudeRef = await gps.text(GPS.longitudeRef);
  const altitude = (await gps.numbers(GPS.altitude))?.[0];
  const isBelow = (await gps.numbers(GPS.altitudeRef))?.[0] === 1;
  return {
    coordinates: ExifFormat.coordinates({ latitude, latitudeRef, longitude, longitudeRef }),
    latitude: latitudeRef === 'S' ? -latitude : latitude,
    longitude: longitudeRef === 'W' ? -longitude : longitude,
    altitude: altitude === undefined ? null : `${Math.round(altitude)} m${isBelow ? ' below sea level' : ''}`,
  };
}

/** Degrees, minutes and seconds as one number. */
const degrees = (parts: number[] | null) => parts && parts.reduce((sum, part, i) => sum + part / 60 ** i, 0);
