'use strict';

// One browser process per test file, created only when a matching test runs.
const { after } = require('node:test');
const { chromium, webkit } = require('playwright');
const name = process.env.IHTML_TEST_BROWSER || 'chromium';
if (!['chromium', 'webkit'].includes(name)) throw new Error('Unknown IHTML_TEST_BROWSER: ' + name);
let launch;
after(async () => { if (launch) await (await launch).close(); });
module.exports = () => launch ??= ({chromium, webkit})[name].launch({headless:true});
