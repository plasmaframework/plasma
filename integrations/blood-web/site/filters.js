// Keep the radios in place so focus and native keyboard navigation survive
// adoption. The module compiler replaces the import with its hashed filename.
import { mountWasm } from './blood-dom.js'

for (const table of document.querySelectorAll('.project-table')) {
  const island = table.querySelector('[data-bw-island="status"]')
  const controls = table.querySelector('.project-choices')
  if (!controls || !island) continue

  const selected = () => controls.querySelector(':checked')
  const sync = () => island.querySelectorAll('.plasma-filters button')[selected().value].click()

  async function enhance() {
    try {
      await mountWasm(island.dataset.bwSrc, island, {
        state: island.dataset.bwState, entry: island.dataset.bwIsland, resume: true
      })
      // Read the current choice again. Further selections during the
      // request already took effect through CSS.
      sync()
      island.dataset.bwHydrated = 'true'
      controls.addEventListener('change', sync)
    } catch {
      island.dataset.enhancement = 'unavailable'
    }
  }

  if (selected().value !== '0') enhance()
  else controls.addEventListener('change', enhance, { once: true })
}
