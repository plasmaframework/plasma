export * from './choice-controllers.js'
export type {Side, Edge, Distance}

type Side = 'top' | 'bottom' | 'left' | 'right'
type Edge = 'start' | 'end'
type Distance = number | ((floating: HTMLElement) => number)

export type AnchorPlacement = Side | `${'top' | 'bottom'}-${Edge}`
export interface AnchorPoint {
  x: number
  y: number
  width?: number
  height?: number
}
export type AnchorTarget = HTMLElement | AnchorPoint
export type AnchorOptions = {
  placement?: Side | `${Side}-${Edge}`
  preferStablePlacement?: boolean
  inset?: boolean
  relativeTo?: string
  offset?: Distance
  offsetX?: Distance
  offsetY?: Distance
}
export function anchor(floating: HTMLElement, target: AnchorTarget, options?: AnchorOptions): () => void
