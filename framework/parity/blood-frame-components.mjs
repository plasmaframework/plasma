// The generated application imports this development fixture via its own entry.
window.lifecycle = []
function mounted({root, frame, frames, signal}) {
  const key = root.dataset.plasmaKey
  if (frames.get('panel') !== window.plasmaFrames.get('panel')) throw Error('Frame registry')
  if ((root.closest('[data-plasma-frame]') ? frames.get('panel') : frames.top) !== frame)
    throw Error('Wrong frame owner')
  window.lifecycle.push('mount ' + key)
  signal.addEventListener('abort', () => window.lifecycle.push('dispose ' + key))
}

export function Outer(handle) {
  mounted(handle)
  handle.root.id = 'outer'
  return label => { handle.root.dataset.label = label }
}

export function Inner(handle) {
  mounted(handle)
  return label => { handle.root.querySelector('output').textContent = label }
}
