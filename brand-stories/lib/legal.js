// Legal configuration and consent wording. Every value shown on /privacy and /terms comes from here,
// so the pages always match what the app actually does.

export function legalConfig(env = process.env, brandName = 'Maison Atelier') {
  const contact = env.CONTACT_EMAIL || '';
  return {
    brandName,
    legalName: env.LEGAL_NAME || '',
    legalAddress: env.LEGAL_ADDRESS || '',
    privacyEmail: env.PRIVACY_EMAIL || contact,
    contactEmail: contact,
    hostingProvider: env.HOSTING_PROVIDER || '',
    hostingRegion: env.HOSTING_REGION || '',
    governingLaw: env.GOVERNING_LAW || '',
    supervisoryAuthority: env.SUPERVISORY_AUTHORITY || '',
    minAge: Number(env.MIN_AGE || 16),
    socialChannels: env.SOCIAL_CHANNELS || 'Instagram',
    effectiveDate: env.LEGAL_EFFECTIVE_DATE || '',
    // Shown verbatim on /privacy: which non-UK/EEA services receive data and the safeguard relied on.
    internationalTransfers: env.INTERNATIONAL_TRANSFERS || '',
    // How long the hosting provider keeps network logs (which can contain IP addresses).
    hostingLogRetention: env.HOSTING_LOG_RETENTION || '',
    archiveReviewYears: Number(env.ARCHIVE_REVIEW_YEARS || 2),
  };
}

// Values that must be set before launch. Production refuses to start without them.
export const REQUIRED_LEGAL = [
  'LEGAL_NAME', 'LEGAL_ADDRESS', 'PRIVACY_EMAIL', 'HOSTING_PROVIDER', 'HOSTING_REGION', 'GOVERNING_LAW',
  'SUPERVISORY_AUTHORITY', 'LEGAL_EFFECTIVE_DATE', 'INTERNATIONAL_TRANSFERS', 'HOSTING_LOG_RETENTION',
];

// Bump the version whenever the wording changes; each story stores the version and exact text it was given.
export const CONSENT_VERSION = '2026-12-v4';

export function consentTexts(l) {
  return {
    // Required: publication on the website. Explicit, because stories often reveal special-category data (GDPR Art. 9(2)(a)).
    site:
      `I am ${l.minAge} or older and this is my own story. I agree that ${l.brandName} may publish it on this website under my username, ` +
      `with any voice recording, including anything it reveals about me such as my health, beliefs or background. ` +
      `I can withdraw at any time and it will be removed. See the Story Terms and Privacy Notice.`,
    // Optional and separate, so saying no to social media never blocks publication on the site (Art. 7(4)).
    social:
      `Optional: ${l.brandName} may also post my story, username and any recording on its social media accounts (${l.socialChannels}). ` +
      `Those platforms also process it under their own terms. If I withdraw, ${l.brandName} will delete its posts but cannot remove copies others have made.`,
  };
}

// Statutory deadline for erasure requests: "without undue delay and in any event within one month" (GDPR Art. 12(3)).
// One month is a calendar month (Reg. 1182/71), not 30 days: 31 Jan -> 28/29 Feb.
export function addCalendarMonths(date, months) {
  const d = new Date(date.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}
