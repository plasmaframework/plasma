import type {Dispatched, Handle, MixinFactory, RemixNode, MixinDescriptor} from '#ui-component'
import type {onAccordionChange as subscribe, AccordionChangeEvent} from './controls.js'
export * from './controls.js'

export type AccordionType = 'single' | 'multiple'
export type AccordionSingleValue = string | null
export type AccordionMultipleValue = string[]
export type AccordionValue = AccordionSingleValue | AccordionMultipleValue
export interface AccordionBaseContextProps {
  children?: RemixNode
  disabled?: boolean
}
export interface AccordionSingleContextProps extends AccordionBaseContextProps {
  type?: 'single'
  value?: AccordionSingleValue
  defaultValue?: AccordionSingleValue
  onValueChange?: (value: AccordionSingleValue) => void
  collapsible?: boolean
}
export interface AccordionMultipleContextProps extends AccordionBaseContextProps {
  type: 'multiple'
  value?: AccordionMultipleValue
  defaultValue?: AccordionMultipleValue
  onValueChange?: (value: AccordionMultipleValue) => void
}
export type AccordionContextProps = AccordionSingleContextProps | AccordionMultipleContextProps
export interface AccordionItemOptions {disabled?: boolean; value: string}
export interface AccordionTriggerOptions {disabled?: boolean}
interface Group {
  readonly collapsible: boolean
  readonly disabled: boolean
  readonly type: AccordionType
  focusItem(name: string, direction: 'first' | 'last' | 'next' | 'previous'): void
  getPanelId(name: string): string
  getTriggerId(name: string): string | undefined
  isOpen(name: string): boolean
  registerItem(entry: {disabled: boolean, value: string, getTriggerNode(): HTMLButtonElement | null}): void
  registerRoot(node: HTMLElement): void
  toggleItem(name: string): void
  unregisterRoot(node: HTMLElement): void
}
interface Item {
  readonly disabled: boolean
  readonly lockedOpen: boolean
  readonly open: boolean
  readonly panelId: string
  readonly triggerId: string
  readonly value: string
  setTriggerNode(node: HTMLButtonElement | null): void
}
export function Context(handle: Handle<AccordionContextProps,Group>): () => RemixNode
export function ItemContext(handle: Handle<AccordionItemOptions & {children?: RemixNode},Item>): () => RemixNode
export const content: MixinFactory<HTMLElement>
export const item: MixinFactory<HTMLElement>
export const root: MixinFactory<HTMLElement>
export const trigger: MixinFactory<HTMLButtonElement, [options?: AccordionTriggerOptions]>
type Handler<N extends HTMLElement> = (event: Dispatched<AccordionChangeEvent,N>, signal: AbortSignal) => void | Promise<void>
export const onAccordionChange: typeof subscribe & (<N extends HTMLElement>(
  handler: Handler<N>,
  capture?: boolean
) => MixinDescriptor<N, ['rmx:accordion-change', Handler<N>, boolean?]>)
