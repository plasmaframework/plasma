import type {MixinFactory} from '#ui-component'
import type {button as attach} from './controls.js'
export * from './controls.js'

export interface ButtonOptions {
  disabled?: boolean
  focusableWhenDisabled?: boolean
}
export const button: typeof attach & MixinFactory<HTMLElement, [options?: ButtonOptions]>
