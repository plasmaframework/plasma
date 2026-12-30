export * from './choice-controllers.js'
export type {Selection, Commands, Select}

import type {Handle, RemixNode, MixinFactory, ElementProps} from '#ui-component'

export type ListboxValue = string | null
export interface ListboxOption {
  value: string
  id: string
  label: string
  textValue?: string | string[]
  disabled?: boolean
}
export interface ListboxRegisteredOption extends ListboxOption {
  readonly node: HTMLElement
  readonly hidden: boolean
}
interface Selection {
  activeValue: ListboxValue
  value: ListboxValue
}
interface Commands {
  select(value: ListboxValue): void
  highlight(value: ListboxValue): void
  highlightSearchMatch(text: string): void
  scrollActiveOptionIntoView(): void
}
export interface ListboxRef extends Commands {
  active: ListboxRegisteredOption | undefined
  selected: ListboxRegisteredOption | undefined
  options: ReadonlyArray<ListboxRegisteredOption>
  matchSearchText(text: string, fromValue?: ListboxValue): ListboxRegisteredOption | null
  selectActive(): void
  navigateFirst(): void
  navigateLast(): void
  navigatePrevious(): void
  navigateNext(): void
}
export interface ListboxContext extends Selection, Commands {
  registerOption(option: ListboxRegisteredOption): void
  navigate(direction: 'next'|'previous'|'first'|'last'): void
}
type Select = (value: ListboxValue, option?: ListboxRegisteredOption) => void
export interface ListboxProviderProps extends Selection {
  onSelect: Select
  onHighlight: Select
  ref?: (api: ListboxRef) => void
  children?: RemixNode
}
export function Context(handle: Handle<ListboxProviderProps,ListboxContext>): () => RemixNode
export const list: MixinFactory<HTMLElement, [], ElementProps>
export const option: MixinFactory<HTMLElement, [option: Omit<ListboxOption,'id'>], ElementProps>
export function listbox(node: HTMLElement,settings?: Partial<ListboxProviderProps>): ListboxRef & {
  update(patch?: Partial<ListboxProviderProps>): void
  destroy(): void
}
