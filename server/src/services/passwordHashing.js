import argon2 from 'argon2'
import { passwordPolicyError } from '../utils/authentication.js'
import { AppError } from '../utils/AppError.js'

export async function hashPassword(password) {
  const policyError = passwordPolicyError(password)
  if (policyError) {
    throw new AppError(policyError, {
      statusCode: 422,
      code: 'INVALID_PASSWORD',
    })
  }

  return argon2.hash(password, { type: argon2.argon2id })
}
