export class AppError extends Error {
  constructor(
    message,
    { statusCode = 500, code = 'INTERNAL_ERROR', details, cause, retryAfterSeconds } = {},
  ) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'AppError'
    this.statusCode = statusCode
    this.code = code
    if (details !== undefined) this.details = details
    if (retryAfterSeconds !== undefined) this.retryAfterSeconds = retryAfterSeconds
  }
}

export class ValidationError extends AppError {
  constructor(issues) {
    super('Request validation failed', {
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      details: { issues },
    })
    this.name = 'ValidationError'
  }
}
