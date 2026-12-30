import { AsyncLocalStorage } from 'node:async_hooks'

const contexts = new AsyncLocalStorage()

export function asyncContext() {
  return (context, next) => contexts.run(context, next)
}

export function getContext() {
  const context = contexts.getStore()
  if (context == null) {
    throw new Error('No request context found. Make sure the asyncContext middleware is installed.')
  }
  return context
}
