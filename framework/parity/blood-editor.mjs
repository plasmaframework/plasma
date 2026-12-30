// Native application entry used by the Blood comparison only.
export function Editor({ root, state, signal }) {
  const button = root.querySelector('button')
  state.count ??= 0
  const log = window.events ??= []
  log.push('mount')
  signal.addEventListener('abort', () => log.push('dispose'))
  let current
  function display(label) {
    current = label
    button.textContent = label + ':' + state.count
  }
  button.addEventListener('click', () => { state.count++; display(current) }, { signal })
  return display
}

export { Editor as Other }
