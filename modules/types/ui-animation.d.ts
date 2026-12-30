import type {LayoutAnimationConfig, MixinDescriptor} from '#ui-component'

export type SpringPreset = 'smooth' | 'snappy' | 'bouncy'
export interface SpringOptions {duration?: number; bounce?: number; velocity?: number}
export interface SpringIterator extends IterableIterator<number> {
  duration: number
  easing: string
  toString(): string
}
type Override = Omit<SpringOptions, 'bounce'>
export const spring: {
  (preset: SpringPreset, overrides?: Override): SpringIterator
  (options?: SpringOptions): SpringIterator
  transition(properties: string | string[], options?: SpringPreset | SpringOptions, overrides?: Override): string
  presets: Record<SpringPreset, {duration: number, bounce: number}>
}
export interface BezierCurve {x1: number; y1: number; x2: number; y2: number}
export interface TweenOptions {from: number; to: number; duration: number; curve: BezierCurve}
type Curve<A,B,C,D> = Readonly<{x1:A, y1:B, x2:C, y2:D}>
export const easings: Readonly<{
  linear: Curve<0,0,1,1>
  ease: Curve<0.25,0.1,0.25,1>
  easeIn: Curve<0.42,0,1,1>
  easeOut: Curve<0,0,0.58,1>
  easeInOut: Curve<0.42,0,0.58,1>
}>
export function tween(options: TweenOptions): Generator<number, number, number>
export function prefersReducedMotion(): boolean

type Timing = {duration: number, easing?: string, delay?: number, composite?: CompositeOperation}
type Effect = Timing & {
  initial?: boolean
  transition?: Record<string, Partial<Timing> | undefined>
  [property: string]: unknown
}
type Animation = boolean | null | undefined | Effect
type Exit<N> = Animation | ((node: N) => Animation)
type Layout = boolean | null | undefined | LayoutAnimationConfig

/** Direct DOM controllers are available without a component root. */
export function animateEntrance(node: Element, config?: Animation, key?: unknown): Promise<void>
export function animateEntrance<N extends EventTarget = Element>(config?: Animation): MixinDescriptor<N,[Animation]>
export function animateExit<N extends Element>(node: N, config?: Exit<N>): Promise<void>
export function animateExit<N extends EventTarget = Element>(config?: Exit<N>): MixinDescriptor<N,[Exit<N>]>
export function animateLayout(node: HTMLElement, mutate: () => void, config?: Layout): globalThis.Animation | undefined
export function animateLayout<N extends EventTarget = Element>(config?: Layout): MixinDescriptor<N,[Layout?]>
