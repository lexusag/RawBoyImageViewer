import { PhotoOrder } from './PhotoOrder.ts';

/** Up to two decimals, without trailing zeros. */
const trim = (value: number) => value.toFixed(2).replace(/\.?0+$/, '');

const PROGRAMS = [
  null, 'Manual', 'Program', 'Aperture priority', 'Shutter priority', 'Creative', 'Action', 'Portrait', 'Landscape',
];
const METERING = [null, 'Average', 'Centre-weighted', 'Spot', 'Multi-spot', 'Multi-segment', 'Partial'];

/** EXIF values as the details panel writes them: plain, short, the way photographers say them. Null: nothing to show. */
export const ExifFormat = {
  /** "1/240 s", "1/8 s", "2 s", "1.3 s". */
  shutter(seconds: number): string | null {
    if (!(seconds > 0)) return null;
    if (seconds >= 1) return `${trim(seconds)} s`;
    const denominator = 1 / seconds;
    // 1/3 s and 0.4 s cameras store as 0.3 and 0.4: keep those as decimals when 1/x isn't near a whole number.
    if (seconds >= 0.3 && Math.abs(denominator - Math.round(denominator)) > 0.05) return `${trim(seconds)} s`;
    return `1/${Math.round(denominator)} s`;
  },

  /** "f/2.8", "f/11". */
  aperture: (f: number): string | null => (f > 0 ? `f/${trim(f)}` : null),

  /** "ISO 100". */
  iso: (value: number): string | null => (value > 0 ? `ISO ${value}` : null),

  /** "0 EV", "+0.3 EV", "−1.7 EV" (a real minus sign). */
  bias(ev: number): string {
    const rounded = Math.round(Math.abs(ev) * 10) / 10;
    return rounded === 0 ? '0 EV' : `${ev > 0 ? '+' : '−'}${trim(rounded)} EV`;
  },

  /** "63 mm", "63 mm (50 mm in 35 mm terms)". */
  focalLength(mm: number | null, equivalent35: number | null): string | null {
    if (mm === null || !(mm > 0)) return null;
    const own = `${trim(mm)} mm`;
    if (equivalent35 === null || !(equivalent35 > 0) || Math.abs(equivalent35 - mm) < 1) return own;
    return `${own} (${trim(equivalent35)} mm in 35 mm terms)`;
  },

  /** EXIF ExposureProgram. */
  program: (value: number): string | null => PROGRAMS[value] ?? null,

  /** EXIF MeteringMode. */
  metering: (value: number): string | null => METERING[value] ?? null,

  /** EXIF Flash: whether it fired, and forced off / auto when it says so. */
  flash(value: number): string {
    const fired = (value & 1) !== 0;
    const mode = (value >> 3) & 3;
    if (mode === 2) return fired ? 'Fired' : 'Off';
    if (mode === 3) return fired ? 'Fired (auto)' : 'Did not fire (auto)';
    return fired ? 'Fired' : 'Did not fire';
  },

  /** EXIF WhiteBalance. */
  whiteBalance: (value: number): string | null => ['Auto', 'Manual'][value] ?? null,

  /** "50.4501° N, 30.5234° E". */
  coordinates(place: {
    latitude: number; latitudeRef?: string | null; longitude: number; longitudeRef?: string | null;
  }): string {
    const { latitude, longitude } = place;
    const northSouth = place.latitudeRef ?? (latitude < 0 ? 'S' : 'N');
    const eastWest = place.longitudeRef ?? (longitude < 0 ? 'W' : 'E');
    return `${Math.abs(latitude).toFixed(4)}° ${northSouth}, ${Math.abs(longitude).toFixed(4)}° ${eastWest}`;
  },

  /**
   * The make and model as one name, without the make twice ("FUJIFILM" + "GFX 50R" → "FUJIFILM GFX 50R", "Canon" +
   * "Canon EOS R5" → "Canon EOS R5").
   */
  camera(make: string | null, model: string | null): string | null {
    const maker = make?.trim() || null;
    const name = model?.trim() || null;
    if (!maker || !name) return name ?? maker;
    return name.toLowerCase().startsWith(maker.toLowerCase().split(' ')[0]) ? name : `${maker} ${name}`;
  },

  /** An EXIF date ("2026:03:01 12:23:15") as a Date in the current time zone. */
  date(exif: string | null): Date | null {
    const text = PhotoOrder.validDate(exif);
    if (!text) return null;
    const [year, month, day, hour, minute, second] = text.split(/[: ]/).map(Number);
    const date = new Date(year, month - 1, day, hour, minute, second);
    // A date that doesn't exist (31 February, 25:00) would become another one.
    return date.getMonth() === month - 1 && date.getDate() === day && minute < 60 && second < 60 ? date : null;
  },
};
