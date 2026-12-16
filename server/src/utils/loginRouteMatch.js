const loginPostRouteMatched = Symbol('loginPostRouteMatched')

export function markLoginPostRoute(request, _response, next) {
  request[loginPostRouteMatched] = true
  next()
}

export function hasMatchedLoginPostRoute(request) {
  return request?.[loginPostRouteMatched] === true
}
