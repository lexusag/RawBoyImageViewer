/** Each is a trip to the host, and folders have thousands of files. */
const AT_ONCE = 8;

/** Runs [work] on [items], a few at a time. */
export async function eachOf<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < items.length) await work(items[next++]);
  }));
}
