// Static hosting settings for cf. Plasma builds the site in Blood.
export default {
  worker: {
    name: 'plasmaweb',
    compatibilityDate: '2026-12-17',
    assets: { htmlHandling: 'auto-trailing-slash', notFoundHandling: '404-page' },
  },
}
