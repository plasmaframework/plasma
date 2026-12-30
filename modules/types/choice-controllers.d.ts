// Mirror the direct DOM exports in choice-controllers.js. Reuse the owning
// module's public types, including the identity of its event constructors.
import type {Dispatched} from '#ui-component'

export {anchor} from './ui-anchor.js'
export {popover} from './ui-popover.js'
export {listbox} from './ui-listbox.js'
export {select, SelectChangeEvent} from './ui-select.js'
export {combobox, ComboboxChangeEvent} from './ui-combobox.js'
export {dialog, DialogChangeEvent} from './ui-dialog.js'
export {tooltip, tooltipGroup, TooltipOpenChangeEvent} from './ui-tooltip.js'
export {autocomplete, AutocompleteValueChangeEvent, AutocompleteQueryChangeEvent} from './ui-autocomplete.js'
export {menu, MenuSelectEvent} from './ui-menu.js'

// Only the component wrappers also accept a handler alone to create a mixin.
type SubscribeToControl<E extends Event> = <N extends HTMLElement>(
  node: N,
  listener: ((event: Dispatched<E,N>, signal: AbortSignal) => void | Promise<void>) | EventListenerObject,
  options?: boolean | AddEventListenerOptions
) => () => void

export const onSelectChange: SubscribeToControl<import('./ui-select.js').SelectChangeEvent>
export const onComboboxChange: SubscribeToControl<import('./ui-combobox.js').ComboboxChangeEvent>
export const onDialogChange: SubscribeToControl<import('./ui-dialog.js').DialogChangeEvent>
export const onTooltipOpenChange: SubscribeToControl<import('./ui-tooltip.js').TooltipOpenChangeEvent>
export const onAutocompleteValueChange: SubscribeToControl<import('./ui-autocomplete.js').AutocompleteValueChangeEvent>
export const onAutocompleteQueryChange: SubscribeToControl<import('./ui-autocomplete.js').AutocompleteQueryChangeEvent>
export const onMenuSelect: SubscribeToControl<import('./ui-menu.js').MenuSelectEvent>
