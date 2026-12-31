import { stream as makeStream } from '../src/stream'

export const stream = makeStream((url, options) => fetch(url, options))
