/** Generate a fresh identifier using the host's secure random source. */
export function createSessionId() {
  return globalThis.crypto.randomUUID()
}

export function createSession(id = createSessionId(), initialData) {
  return new Session(id, initialData)
}

export class Session {
  #original
  #id
  #remove
  #values
  #incoming
  #outgoing = new Map()
  #destroyed = false
  #dirty

  constructor(id = createSessionId(), initialData) {
    this.#original = this.#id = id
    this.#values = new Map(Object.entries(initialData?.[0] ?? {}))
    this.#incoming = new Map(Object.entries(initialData?.[1] ?? {}))
    // Incoming flash expires on save even when nobody reads it.
    this.#dirty = this.#incoming.size !== 0
  }

  #writable() {
    if (this.#destroyed) throw new Error('Session has been destroyed')
  }

  get data() {
    return [Object.fromEntries(this.#values), Object.fromEntries(this.#outgoing)]
  }

  get deleteId() { return this.#remove }

  destroy() {
    this.#destroyed = true
    if (this.#id !== this.#original) this.#remove = this.#original
    this.#values.clear()
    this.#incoming.clear()
    this.#outgoing.clear()
  }

  get destroyed() { return this.#destroyed }
  get dirty() { return this.#dirty }

  flash(key,value) {
    this.#writable()
    this.#outgoing.set(key,value)
    this.#dirty = true
  }

  get(key) { return this.#values.get(key) ?? this.#incoming.get(key) }
  has(key) { return this.#values.has(key) || this.#incoming.has(key) }
  get id() { return this.#id }

  regenerateId(deleteOldSession = false) {
    this.#writable()
    // Fail atomically if the host cannot generate a replacement.
    this.#id = createSessionId()
    if (deleteOldSession) this.#remove = this.#original
    this.#dirty = true
  }

  set(key,value) {
    this.#writable()
    if (value == null) this.#values.delete(key)
    else this.#values.set(key,value)
    this.#dirty = true
  }

  get size() { return this.#values.size + this.#incoming.size }

  unset(key) {
    this.#writable()
    this.#values.delete(key)
    this.#dirty = true
  }
}
