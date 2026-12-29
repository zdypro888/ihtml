'use strict';

// Reuse a process across tests, then rotate idle WebKit instances in long suites.
// This bounds the number of short-lived contexts accumulated by a single process.
const { after } = require('node:test');
const { chromium, webkit } = require('playwright');
const name = process.env.IHTML_TEST_BROWSER || 'chromium';
if (!['chromium', 'webkit'].includes(name)) throw new Error('Unknown IHTML_TEST_BROWSER: ' + name);
let launch, uses = 0;
after(async () => { if (launch) await (await launch).close(); });
module.exports = async () => {
  if (launch) {
    const browser = await launch;
    if (!browser.isConnected() || (name === 'webkit' && uses >= 40 && !browser.contexts().length)) {
      launch = undefined;
      uses = 0;
      await browser.close();
    }
  }
  uses++;
  return launch ??= ({chromium, webkit})[name].launch({headless:true});
};
