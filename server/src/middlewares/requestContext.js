import { randomUUID } from 'node:crypto'

export function attachRequestContext(request, _response, next) {
  request.requestId = randomUUID()
  next()
}
