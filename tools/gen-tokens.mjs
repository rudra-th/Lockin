#!/usr/bin/env node
/* Write extension/ui/tokens.css from the app's design tokens. */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { TOKENS, tokensCss } from './tokens.mjs';

mkdirSync(path.dirname(TOKENS), { recursive: true });
writeFileSync(TOKENS, tokensCss(), 'utf8');
console.log(`tokens  extension/ui/tokens.css  ·  ${tokensCss().split('\n').length} lines`);
