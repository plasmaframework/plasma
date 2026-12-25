// The input already exists. Read any typing that happened during loading.
export function TripNote({ root, signal }) {
  const input = root.querySelector('input')
  const count = root.querySelector('#count')
  const label = root.querySelector('label')
  function measure() {
    count.textContent = input.value.length + ' / ' + input.maxLength
  }
  measure()
  input.addEventListener('input', measure, { signal })
  return destination => {
    label.textContent = 'Trip note for ' + destination
  }
}
