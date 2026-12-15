// Import FIRST in a hardening test that needs a known, random APP_SECRET (config.js reads it once, at load).
import { randomBytes } from 'node:crypto'

process.env.APP_SECRET ??= randomBytes(32).toString('base64')
