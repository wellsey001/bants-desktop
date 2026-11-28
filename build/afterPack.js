// Linux only: AppImages can't use Chromium's setuid sandbox helper (it has to be owned by root),
// and newer Ubuntus block the other kind for apps that aren't installed, so Electron AppImages
// close the moment they open. Chromium checks this before any of our code runs, so the switch
// has to be on the command line: the real program becomes bants.bin, and `bants` is a tiny
// script that starts it with --no-sandbox. The page itself stays locked down (context isolation,
// no Node in the page).
const fs = require('fs');
const path = require('path');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'linux') return;
  const name = context.packager.executableName; // "bants"
  const exe = path.join(context.appOutDir, name);
  fs.renameSync(exe, exe + '.bin');
  fs.writeFileSync(exe, `#!/bin/bash\nHERE="$(dirname "$(readlink -f "$0")")"\nexec "$HERE/${name}.bin" --no-sandbox "$@"\n`);
  fs.chmodSync(exe, 0o755);
};
