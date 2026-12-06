// Bakes build-time defaults for the desktop app: the share-link server, and whether Link is included.
import { writeFileSync } from 'node:fs';
const shareServer = process.env.CAST_SHARE_SERVER ?? '';
const link = process.env.CAST_LINK !== '0';
writeFileSync(new URL('../electron/defaults.json', import.meta.url), JSON.stringify({ shareServer, link }, null, 2) + '\n');
console.log(`electron/defaults.json: shareServer=${shareServer || '(none)'} link=${link}`);
