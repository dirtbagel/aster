// Checks that bugs fixed before stay fixed, each by doing what used to go wrong:
//   npm run build && npm run check:fixes            (or one: node scripts/check-fixes.mjs "seek bar")
// It uses Edge, or the browser in CHECK_BROWSER, as check-start.mjs does.
import { run } from './checks/harness.mjs';
import sizes24 from './checks/window-size-2.4.mjs';
import fixes242 from './checks/fixes-2.4.2.mjs';
import fixes241 from './checks/fixes-2.4.1.mjs';
import fixes231 from './checks/fixes-2.3.1.mjs';
import fixes21 from './checks/fixes-2.1.mjs';
import fixes23 from './checks/fixes-2.3.mjs';
import fixes22 from './checks/fixes-2.2.mjs';
import fixes211 from './checks/fixes-2.1.1.mjs';
import fixes191 from './checks/fixes-1.9.1.mjs';
import fixes204 from './checks/fixes-2.0.4.mjs';
import phone204 from './checks/fixes-2.0.4-phone.mjs';

const ok = await run({ ...fixes242, ...fixes241, ...sizes24, ...fixes231, ...fixes23, ...fixes22, ...fixes211, ...fixes21, ...fixes204, ...phone204, ...fixes191 }, process.argv[2]);
console.log(ok ? 'Every fix still holds.' : 'Something that was fixed is broken again.');
process.exit(ok ? 0 : 1);
