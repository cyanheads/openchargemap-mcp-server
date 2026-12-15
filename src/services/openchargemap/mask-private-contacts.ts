/**
 * @fileoverview Withhold household contacts in station notes before caching them.
 * @module services/openchargemap/mask-private-contacts
 */

import type { RawPoi } from './types.js';

const WITHHELD = '[contact withheld]';

/** Start only at a local-part boundary so each possible mailbox is scanned once. */
const EMAIL = /(?<![\w.+%'-])[\w.+%'-]+@[\w-]+(?:\.[\w-]+)+/g;

/** Match a complete messaging link before masking mailboxes embedded in its query. */
const messagingHost =
  /(?<![\w./-])(?:(?:https?:)?\/\/)?(?:www\.)?(?:(?:[\w.-]+\.)?whatsapp\.com|wa\.me|signal\.(?:me|group)|t\.me|telegram\.me)\.?(?::\d+)?(?=[/?#\s<>,;:!?)}\]"'»’”]|$)/
    .source;
const urlStart = /(?:https?:\/\/|www\.)/.source;
// A comma or semicolon can separate a bare messaging link from an ordinary URL.
const urlRest = String.raw`[^\s<>,;]*(?:[,;](?!${urlStart}|${messagingHost})[^\s<>,;]*)*`;
const LINKS = new RegExp(`(?:(${messagingHost})|${urlStart})${urlRest}`, 'gi');

function maskLink(link: string, messaging: string | undefined): string {
  if (!messaging) return link;
  let end = link.length;
  while (end && /[.,;:!?)}\]"'»’”]/.test(link.charAt(end - 1))) end--;
  return WITHHELD + link.slice(end);
}

/** Keep IDs, gate instructions, prices, dates and opening hours separate from adjacent phones. */
const clock = /(?:[01]\d|2[0-3])\.?[0-5]\d/.source;
const NON_PHONE = new RegExp(
  [
    `${urlStart}[^\\s<>]+`,
    /\bid\d+\b/.source,
    /\bgate *#?\d{1,4}\b|[$£€] *\d{0,4}[.,]\d{1,4}\b/.source,
    /(?<!\d[./-])\b(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4})(?:\b|(?=T\d\d:))(?![./-]\d)/
      .source,
    /\b(?:24\/7|\d{1,2}:\d{2})\b/.source,
    `(\\b${clock}[ \\u00a0\\u202f]*[-–/][ \\u00a0\\u202f]*${clock}\\b)(?![./-]\\d)`,
  ].join('|'),
  'gi',
);

/**
 * Prefer a space before another complete number. Otherwise take up to 15 digits (E.164),
 * allowing bounded separators and international trunk prefixes like +44 (0)20.
 */
const number = /(?:\+[ \u00a0]?)?\(?\d(?:(?:[./]|[ \u00a0\u202f()–-]{0,4})\d){6,14}/.source;
const PHONE = new RegExp(`${number}?(?=[ \\u00a0\\u202f]+${number})|${number}`, 'g');

/** Only trunk and international prefixes admit spaces around the slash. */
const SPLIT_PHONE =
  /(?<!\d)((?:0|\+[ \u00a0]?\d)(?:[ \u00a0\u202f()–-]{0,4}\d){0,13})[ \u00a0\u202f]?\/[ \u00a0\u202f]?(?=(\d(?:[ \u00a0\u202f()–-]{0,4}\d){0,5}))/g;

function maskPhones(text: string): string {
  return text
    .replace(SPLIT_PHONE, (match, prefix: string, subscriber: string) => {
      const digits = (prefix + subscriber).replace(/\D/g, '').length;
      return digits >= 7 ? `${prefix}/` : match;
    })
    .replace(PHONE, WITHHELD);
}

/** Only OCM's explicit private-individual flag authorizes suppressing station text. */
export function maskPrivateContacts(poi: RawPoi, text: string): string {
  if (poi.OperatorInfo?.IsPrivateIndividual !== true) return text;
  const notes = text.replace(LINKS, maskLink).replace(EMAIL, WITHHELD);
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
    result += maskPhones(notes.slice(start, match.index)) + match[0];
    start = match.index + match[0].length;
  }
  return result + maskPhones(notes.slice(start));
}
