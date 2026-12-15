/**
 * @fileoverview Withhold household contacts in station notes before caching them.
 * @module services/openchargemap/mask-private-contacts
 */

import type { RawPoi } from './types.js';

const WITHHELD = '[contact withheld]';

/** Start only at a local-part boundary so each possible mailbox is scanned once. */
const EMAIL = /(?<![\w.+%'-])[\w.+%'-]+@[\w-]+(?:\.[\w-]+)+/g;

/** Keep IDs, gate instructions, prices, dates and opening hours separate from adjacent phones. */
const clock = /(?:[01]\d|2[0-3])\.?[0-5]\d/.source;
const NON_PHONE = new RegExp(
  [
    /(?:https?:\/\/|www\.)[^\s<>]+|\bid\d+\b/.source,
    /\bgate *#?\d{1,4}\b|[$£€] *\d{0,4}[.,]\d{1,4}\b/.source,
    /(?<!\d[./-])\b(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4})(?:\b|(?=T\d\d:))(?![./-]\d)/
      .source,
    /\b(?:24\/7|\d{1,2}:\d{2})\b/.source,
    `(\\b${clock} *[-–] *${clock}\\b)(?![./-]\\d)`,
  ].join('|'),
  'gi',
);

/**
 * Prefer a space before another complete number. Otherwise take up to 15 digits (E.164),
 * allowing bounded separators and international trunk prefixes like +44 (0)20.
 */
const number = /(?:\+[ \u00a0]?)?\(?\d(?:(?:[./]|[ \u00a0\u202f()–-]{0,4})\d){6,14}/.source;
const PHONE = new RegExp(`${number}?(?=[ \\u00a0\\u202f]+${number})|${number}`, 'g');

/** Only OCM's explicit private-individual flag authorizes suppressing station text. */
export function maskPrivateContacts(poi: RawPoi, text: string): string {
  if (poi.OperatorInfo?.IsPrivateIndividual !== true) return text;
  const notes = text.replace(EMAIL, WITHHELD);
  let result = '';
  let start = 0;
  for (const match of notes.matchAll(NON_PHONE)) {
    /**
     * A clock-like range after an area code belongs to the phone. Look back at most
     * one prefix, stopping at any protected value such as a gate number or a price.
     */
    if (match[1]) {
      const prefix = notes.slice(Math.max(start, match.index - 11), match.index);
      if (/(?<!\d)\d{1,5}\)?[ \u00a0\u202f./–-]{1,4}$/.test(prefix)) continue;
    }
    result += notes.slice(start, match.index).replace(PHONE, WITHHELD) + match[0];
    start = match.index + match[0].length;
  }
  return result + notes.slice(start).replace(PHONE, WITHHELD);
}
