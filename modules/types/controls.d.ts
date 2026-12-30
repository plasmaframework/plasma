import type {Dispatched} from '#ui-component'
import type {ButtonOptions} from './ui-button.js'
import type {ToggleOptions} from './ui-toggle.js'
import type {TabsContextProps} from './ui-tabs.js'
import type {AccordionContextProps, AccordionType, AccordionValue} from './ui-accordion.js'

interface Controller<P> {
  update(patch?: Partial<P>): void
  destroy(): void
}
type Listener<E extends Event> = <N extends HTMLElement>(
  node: N, listener: ((event: Dispatched<E,N>, signal: AbortSignal) => void) | EventListenerObject,
  options?: AddEventListenerOptions | boolean
) => () => void

export class ToggleChangeEvent extends Event {
  readonly checked: boolean
  constructor(checked: boolean)
}
export class TabsChangeEvent extends Event {
  readonly activeTab: string
  readonly previousActiveTab: string | null
  constructor(activeTab: string, previousActiveTab: string | null)
}
export class AccordionChangeEvent extends Event {
  readonly accordionType: AccordionType
  readonly itemValue: string
  readonly value: AccordionValue
  constructor(value: AccordionValue, init: {accordionType: AccordionType, itemValue: string})
}
declare global {
  interface HTMLElementEventMap {
    'rmx:toggle-change': ToggleChangeEvent
    'rmx:tabs-change': TabsChangeEvent
    'rmx:accordion-change': AccordionChangeEvent
  }
}
export const onToggleChange: Listener<ToggleChangeEvent>
export const onTabsChange: Listener<TabsChangeEvent>
export const onAccordionChange: Listener<AccordionChangeEvent>
export function button(node: HTMLElement, options?: ButtonOptions): Controller<ButtonOptions>
export function toggle(node: HTMLElement, options?: ToggleOptions): Controller<ToggleOptions>
export function tabs(node: HTMLElement, options?: TabsContextProps): Controller<TabsContextProps>
export function accordion(node: HTMLElement, options?: AccordionContextProps): Controller<AccordionContextProps>
export function mount(container?: ParentNode): Map<HTMLElement, Controller<ButtonOptions | ToggleOptions | TabsContextProps | AccordionContextProps>>
