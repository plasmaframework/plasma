// Only signed middleware restores a verified identifier. Raw stores retain
// their independent last-write-wins contract for ordinary direct calls.
const restored = new WeakMap()

export function restore(session, id) {
  if (typeof id === 'string' && id && session.id === id) restored.set(session, id)
}

export function updating(session) {
  return !session.destroyed && restored.has(session) && restored.get(session) === session.id
}
