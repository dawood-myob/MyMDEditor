import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';
import { buildReference } from '../src/modules/api/reference.js';

const target = fileURLToPath(new URL('../../client/src/site/api-reference.json', import.meta.url));
fs.writeFileSync(target, `${JSON.stringify(buildReference(loadConfig({})), null, 2)}\n`);
console.log(`Wrote ${target}`);
