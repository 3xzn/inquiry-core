import {connectStorage} from './store.js'

export function openStore(options) {
  return connectStorage(options)
}
