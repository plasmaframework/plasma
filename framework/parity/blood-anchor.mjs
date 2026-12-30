import { placement } from './ui-motion.mjs'

const {anchor} = location.hostname === 'reference.invalid' ?
  await import('@remix-run/ui/anchor') : await import('/anchor.js')

export async function observe() {
  const rows = await placement(anchor)
  const panel = document.createElement('div')
  document.body.append(panel)
  for (const side of ['top', 'right', 'bottom', 'left']) {
    for (const align of ['', '-start', '-end']) {
      const placement = side + align
      for (const [x,y] of [[-80,-60], [18,14], [308,224], [530,418], [665,530], [74,387]]) {
        for (const [width,height] of [[34,22], [304,230], [800,650]]) {
          for (const inset of [false,true]) {
            panel.style.cssText = `position:fixed;width:${width}px;height:${height}px`
            const stop = anchor(panel, {x,y,width:55,height:31}, {placement,inset,offset:5,offsetX:-1.5,offsetY:3})
            const rect = panel.getBoundingClientRect()
            rows.push([[placement,x,y,width,height,inset],panel.dataset.anchorPlacement,rect.x,rect.y,
              rect.width,rect.height,panel.style.maxWidth,panel.style.maxHeight])
            stop()
          }
        }
      }
    }
  }
  panel.remove()
  return rows
}
