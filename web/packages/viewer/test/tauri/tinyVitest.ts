/**
 * The few parts of Vitest that `contract.ts` uses, for a page Vitest can't run: one served by a Tauri app. Tests run one
 * after another. The types come from Vitest itself: `vite.config.ts` puts this in its place only when bundling.
 */

type Work = () => unknown;
interface Group {
  name: string;
  before: Work[];
  after: Work[];
}

const groups: Group[] = [{ name: '', before: [], after: [] }];
const tests: { name: string; work: Work; groups: Group[] }[] = [];

export function describe(name: string, define: () => void) {
  groups.push({ name, before: [], after: [] });
  define();
  groups.pop();
}
export const beforeEach = (work: Work) => void groups.at(-1)!.before.push(work);
export const afterEach = (work: Work) => void groups.at(-1)!.after.push(work);
export const test = (name: string, work: Work) => void tests.push({ name, work, groups: [...groups] });

/** Runs everything that was defined and says how many tests failed. */
export async function runAll(report: (line: string) => Promise<unknown>): Promise<number> {
  let failed = 0;
  for (const { name, work, groups } of tests) {
    const start = performance.now();
    const errors: unknown[] = [];
    const attempt = async (work: Work) => {
      try {
        await work();
      } catch (e) {
        errors.push(e);
      }
    };
    await attempt(async () => {
      for (const before of groups.flatMap((g) => g.before)) await before();
      await work();
    });
    for (const after of groups.flatMap((g) => g.after)) await attempt(after);
    if (errors.length > 0) failed++;
    const title = [...groups.map((g) => g.name).filter(Boolean), name].join(' > ');
    await report(`${errors.length > 0 ? 'FAIL' : 'ok  '} ${title} (${Math.round(performance.now() - start)} ms)`);
    for (const e of errors) await report(`     ${e instanceof Error ? (e.stack ?? e.message) : show(e)}`);
  }
  await report(`${tests.length} tests, ${failed} failed`);
  return tests.length === 0 ? 1 : failed;
}

const show = (value: unknown) => (value instanceof Error ? String(value) : (JSON.stringify(value) ?? String(value)));

/** Whether [actual] is like [expected]; with [partly], objects may have more than was asked for. */
function matches(actual: unknown, expected: unknown, partly: boolean): boolean {
  if (Object.is(actual, expected)) return true;
  if (typeof actual !== 'object' || typeof expected !== 'object' || !actual || !expected) return false;
  if (Array.isArray(actual) !== Array.isArray(expected)) return false;
  const keys = Object.keys(expected);
  if ((!partly || Array.isArray(expected)) && Object.keys(actual).length !== keys.length) return false;
  return keys.every((k) => k in actual && matches(actual[k as never], expected[k as never], partly));
}

function matchers(actual: unknown, not = false) {
  const check = (what: string, passed: boolean, expected: unknown) => {
    if (passed === not) throw new Error(`Expected ${show(actual)} ${not ? 'not ' : ''}${what} ${show(expected)}`);
  };
  return {
    toBe: (expected: unknown) => check('to be', Object.is(actual, expected), expected),
    toEqual: (expected: unknown) => check('to equal', matches(actual, expected, false), expected),
    toMatchObject: (expected: unknown) => check('to match', matches(actual, expected, true), expected),
    toContain: (expected: unknown) => check('to contain', (actual as unknown[]).includes(expected), expected),
    toBeLessThan: (expected: number) => check('to be under', (actual as number) < expected, expected),
    toBeGreaterThan: (expected: number) => check('to be over', (actual as number) > expected, expected),
  };
}

export const expect = Object.assign(
  (actual: unknown) => ({
    ...matchers(actual),
    not: matchers(actual, true),
    rejects: {
      async toMatchObject(expected: unknown) {
        const outcome = await (actual as Promise<unknown>).then(
          (value) => ({ value }),
          (error: unknown) => ({ error }),
        );
        if (!('error' in outcome)) throw new Error(`Expected a rejection like ${show(expected)}, got ${show(outcome.value)}`);
        matchers(outcome.error).toMatchObject(expected);
      },
    },
  }),
  {
    poll: (get: () => unknown, { timeout = 1000 } = {}) => ({
      async toBe(expected: unknown) {
        const end = performance.now() + timeout;
        while (!Object.is(await get(), expected)) {
          if (performance.now() > end) throw new Error(`Still ${show(await get())} after ${timeout} ms, not ${show(expected)}`);
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      },
    }),
  },
);
