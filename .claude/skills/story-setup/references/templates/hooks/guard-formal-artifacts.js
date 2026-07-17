#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const guard = path.resolve(__dirname, '../skills/story-board/scripts/guard-formal-artifacts.js');
if (fs.existsSync(guard)) require(guard);
