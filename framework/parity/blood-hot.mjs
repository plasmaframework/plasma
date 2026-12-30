// A native equivalent of the Clock in hot-fixture.mjs. A compatible edit
// retains the state object. A changed setup version restarts the counter.
export const version = 1

export function TripNote({ root, signal, state }) {
  state.count ??= version
  root.querySelector('label').textContent = 'A:' + state.count++
  root.querySelector('input').addEventListener('input', () => {
    window.edits = (window.edits ?? 0) + 1
  }, { signal })
}
