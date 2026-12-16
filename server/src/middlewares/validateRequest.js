import { ValidationError } from '../utils/AppError.js'

const requestParts = new Set(['body', 'params', 'query'])

export function validateRequest(validators) {
  for (const [part, validator] of Object.entries(validators)) {
    if (!requestParts.has(part) || typeof validator !== 'function') {
      throw new TypeError(`Invalid request validator for "${part}"`)
    }
  }

  return function requestValidationMiddleware(request, _response, next) {
    try {
      const validated = {}
      const issues = []

      for (const [part, validator] of Object.entries(validators)) {
        const result = validator(request[part] ?? {})

        if (!result || !Array.isArray(result.issues)) {
          throw new TypeError(`Validator for "${part}" must return an issues array`)
        }

        validated[part] = result.value
        issues.push(
          ...result.issues.map((issue) => ({
            source: part,
            field: issue.field,
            message: issue.message,
          })),
        )
      }

      if (issues.length > 0) {
        next(new ValidationError(issues))
        return
      }

      request.validated = validated
      next()
    } catch (error) {
      next(error)
    }
  }
}
