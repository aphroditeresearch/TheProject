'use strict';
// Fails if api/_site.js wasn't rebuilt after src/index.html changed (run `npm run site`).
const fs = require('fs');
const { hashOf, SRC } = require('./build-site');
const site = require('../api/_site');
if (site.src !== hashOf(fs.readFileSync(SRC, 'utf8'))) { console.error('api/_site.js is out of date: run `npm run site`'); process.exit(1); }
console.log('api/_site.js is up to date');
