/**
 * @fileoverview Contact formats in private station text.
 * @module tests/services/mask-private-contacts.test
 */

import { expect, it } from 'vitest';
import { maskPrivateContacts } from '@/services/openchargemap/mask-private-contacts.js';

const privateStation = { OperatorInfo: { IsPrivateIndividual: true } };

it.each([
  '+12025550142',
  '+1234567890123',
  '+49 12 34 56 78',
  '+123\u00a045\u00a0678\u00a0901',
  '01.23.45.67.89',
  '(202) 555-0142',
  '+44 (0)20 7946 0123',
  '+44 20 7946-0123',
  '202-555-0142',
  '2025550142',
  '03-1234-1234',
  '03 1234-1234',
  '(03) 1234-1234',
  '020 1234-1234',
  '+61 (0)3 1234-1234',
  '020-1234-1234',
  '+44 20 1234-1234',
  '05.12.3456.789',
  '202/555-0142',
  '+49 30/12345678',
  '555-0142',
  'mail.box+tag@sub.example.org',
  'https://wa.me/4915123456789',
  'https://api.whatsapp.com/send?phone=4915123456789',
  'https://api.whatsapp.com/send?text=host@example.org',
  'https://signal.me/#p/+4915123456789',
  'signal.group/#abc',
  'wa.me/4915123456789',
  'https://t.me/+AbCdEf12345',
  'www.Telegram.me/Handle',
  'HTTP://WWW.WA.ME/name',
  '//wa.me/handle',
  '//WWW.SIGNAL.ME/#p/+4915123456789',
  'https://wa.me./handle',
  'whatsapp.com.:443/send',
  'whatsapp.com/send?text=hi',
  'sub.api.whatsapp.com/send?phone=4915123456789',
  '06221 / 123456',
  '06221 /123456',
  '06221/ 123456',
  '+49 6221 / 123456',
  '0176 / 12 34 56 78',
  '0176\u00a0/\u202f123456',
])('withholds repeated contacts (%s) without changing punctuation', (contact) => {
  const text = `Call ${contact}, or ${contact}.`;
  expect(maskPrivateContacts(privateStation, text)).toBe(
    'Call [contact withheld], or [contact withheld].',
  );
});

it.each([
  'Gate 2, code 135790. Pay €0.30/kWh. Open 07:30–18:30, 24/7.',
  '2026-03-17, 17/03/2026, 17.03.2026, 0900-1700',
  'https://example.org/123456789?x=12345678 www.example.org/id123456789',
  'https://example.org / store / id1234567890?mt=8',
  'Gate 2. Open 09:00 - 17:00',
  'Gate 2. 2026-03-17 07:30-18:30',
  'Gate 4. 08.00–18.00',
  '2026-10-31T08:30:00Z',
  'Gate 2 0900-1700',
  '€0.30 0900-1700',
  'Gate #1234 (0900-1700), €0.23/kWh',
  '(08.00–18.00) (Gate 2) ($1.50)',
  'visits@home, x.y@ and @example.org',
  'CCS 50 / 150 / 300 kW',
  '0900 / 1700',
  '0900/1700',
  'Bays 12 / 14 / 16 / 18',
  '0.35 / 0.45 / 0.55 EUR',
  '2025 / 2026',
  '01 / 02 / 2026',
  'Opens 10. 12. 2026',
  '012 / 345',
  '012  / 3456',
  'https://wa.me.example.org/123456789',
  'https://notwhatsapp.com/123456789',
  'https://example.org/t.me/123456789',
  'https://sub.t.me/name',
  'https://example.org/a//wa.me/handle',
  'https://example.org/wa.me./handle',
  'https://example.org/path?tag=first,second',
  'https://example.org,wa.me.example.org/help',
])('keeps non-contact text (%s)', (text) => {
  expect(maskPrivateContacts(privateStation, text)).toBe(text);
});

it.each([
  ['Gate 2. 555-0142', 'Gate 2. [contact withheld]'],
  ['https://example.org,wa.me/handle', 'https://example.org,[contact withheld]'],
  ['https://example.org;api.whatsapp.com/send', 'https://example.org;[contact withheld]'],
  ['t.me/first,//signal.group/#invite', '[contact withheld],[contact withheld]'],
  ['(https://t.me/host).', '([contact withheld]).'],
  ['06221 / 123456 06221 / 123456', '[contact withheld] [contact withheld]'],
  ['wa.me/host,https://example.org/12345678', '[contact withheld],https://example.org/12345678'],
  [
    'https://example.org/12345678,https://t.me/host',
    'https://example.org/12345678,[contact withheld]',
  ],
  ['https://wa.me', '[contact withheld]'],
  ['Gate 2 06221 / 123456', 'Gate 2 [contact withheld]'],
  ['2025550142\u00a02025550142', '[contact withheld]\u00a0[contact withheld]'],
  ['2025550142 (0900-1700)', '[contact withheld] (0900-1700)'],
  ['€0.30 020-1234-1234', '€0.30 [contact withheld]'],
  ['Gate #1234 03-1234-1234', 'Gate #1234 [contact withheld]'],
  ['Gate 2 (202) 555-0142', 'Gate 2 [contact withheld]'],
  ['555-0142 24/7', '[contact withheld] 24/7'],
  ['$0.30 202-555-0142', '$0.30 [contact withheld]'],
  ['555-0142 555-0142', '[contact withheld] [contact withheld]'],
  ['(202) 555-0142 (202) 555-0142', '[contact withheld] [contact withheld]'],
  ['2025550142 2025550142', '[contact withheld] [contact withheld]'],
  ['202-555-0142 08:00', '[contact withheld] 08:00'],
])('separates adjacent values in %s', (text, expected) => {
  expect(maskPrivateContacts(privateStation, text)).toBe(expected);
});

function scanCpuUs(text: string, calls: number): number {
  const start = process.threadCpuUsage();
  for (let i = 0; i < calls; i++) maskPrivateContacts(privateStation, text);
  const elapsed = process.threadCpuUsage(start);
  return (elapsed.user + elapsed.system) / calls;
}

it.each(['0', 'a.', 'wa.me/', '  \r\n', '§1 x'])(
  'keeps private contact scanning linear (%#)',
  { timeout: 0 },
  (unit) => {
    const input = (size: number) =>
      unit.repeat(Math.ceil(size / unit.length)) + (unit === '§1 x' ? '\ny' : '');
    const small = input(5000);
    for (let size = 10_000; size <= 320_000; size *= 2) {
      const large = input(size);
      let bestUs = Infinity;
      let growth = Infinity;
      for (let i = 0; i < 3; i++) {
        const baselineUs = scanCpuUs(small, 8);
        const elapsedUs = scanCpuUs(large, 1);
        bestUs = Math.min(bestUs, elapsedUs);
        growth = Math.min(growth, elapsedUs / baselineUs);
      }
      expect(bestUs).toBeLessThan(250_000);
      expect(growth).toBeLessThan(256);
    }
  },
);
