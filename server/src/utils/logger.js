export function logError({ statusCode, method, path, code, errorType }) {
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'request_error',
      statusCode,
      method,
      path,
      code,
      ...(errorType ? { errorType } : {}),
      timestamp: new Date().toISOString(),
    }),
  )
}

export function logDatabaseError({ event, error }) {
  console.error(
    JSON.stringify({
      level: 'error',
      event,
      errorType: error?.name || 'UnknownError',
      timestamp: new Date().toISOString(),
    }),
  )
}

export function logPasswordVerificationError(error) {
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'password_verification_failed',
      errorType: error?.name || 'UnknownError',
      timestamp: new Date().toISOString(),
    }),
  )
}

export function logAuditWriteFailure(action) {
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'audit_write_failed',
      action,
      timestamp: new Date().toISOString(),
    }),
  )
}
