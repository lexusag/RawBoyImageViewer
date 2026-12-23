// What installed apps are told about updates (the address is in windows-installer.yml), from a folder with a release's signed installers:
//
//   node windows/tools/update-manifest.mjs v0.8.0 folder > latest.json
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [tag, folder] = process.argv.slice(2);
const platform = (arch) => {
  const name = `RawBoy-Viewer-${tag}-${arch}-setup.exe`;
  return {
    signature: readFileSync(join(folder, `${name}.sig`), 'utf8').trim(),
    url: `https://github.com/lexusag/RawBoyImageViewer/releases/download/${tag}/${name}`,
  };
};
console.log(JSON.stringify({
  version: tag.slice(1), pub_date: new Date().toISOString(),
  platforms: { 'windows-x86_64': platform('x64'), 'windows-aarch64': platform('arm64') },
}, null, 2));
