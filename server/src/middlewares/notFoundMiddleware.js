export function notFoundMiddleware(_request, response) {
  response.status(404).json({
    status: 'error',
    error: {
      code: 'NOT_FOUND',
      message: 'Route not found',
    },
  })
}
