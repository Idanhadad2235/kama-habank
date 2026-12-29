// config.js — settings that change when the site goes live.

export const CONFIG = {
  // The public address, for the WhatsApp share text. Empty = the address the page was opened from.
  siteUrl: "https://kamahabank.co.il/",

  // Address of the message inbox (a Google Apps Script web app, see backend/Code.gs).
  // Empty = test mode: chat messages are kept only on this device.
  messagesUrl: "https://script.google.com/macros/s/AKfycbyWWzJgy8QEMhwUFn9Zj3GJd7EtgNY03w2DTkbh7bTwbwHqYsMhVIWucSR5u10O3lOHlw/exec",

  // Test mode for the preview: with no messagesUrl, chat messages are kept on this device so the flow can be tried.
  // On the live site this stays false: until the inbox is connected, the chat offers answers only, no message box.
  testInbox: false,

  // Cloudflare Web Analytics token. Empty = no visit counting.
  analyticsToken: "d738c14783984fde9d1828400a87c625",

  // Shown on the legal pages. Fill in before going live.
  owner: { name: "עידן אברהם חדד", email: "hadadbusiness333@gmail.com", court: "באר שבע", a11yContact: "עידן אברהם חדד, hadadbusiness333@gmail.com" },

  // The mortgage check (the tracks and their interest). Off for now: the site says it is coming soon.
  mortgageCheck: false,
  // Upload of the yearly mortgage report (only when mortgageCheck is on). Off until the reader is checked on real reports.
  mortgageUpload: false,

  // Shows a "draft for the lawyer" note on the legal pages.
  legalDraft: false,
  legalUpdated: "2026-12-03",
  privacyUpdated: "2026-12-29",
};
