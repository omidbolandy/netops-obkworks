import { randomUUID } from 'node:crypto'
import { createInitialAdminBootstrapRepository } from '../repositories/initialAdminBootstrapRepository.js'
import { canonicalizeEmail, passwordPolicyError } from '../utils/authentication.js'
import { AppError } from '../utils/AppError.js'
import { hashPassword } from './passwordHashing.js'

async function unconfiguredTransaction() {
  throw bootstrapError(
    'Bootstrap requires its dedicated database connection.',
    'BOOTSTRAP_DATABASE_CONFIG_INVALID',
    503,
  )
}

function bootstrapError(message, code, statusCode) {
  return new AppError(message, { statusCode, code })
}

export function createInitialAdminBootstrapService({
  integrityTransaction = unconfiguredTransaction,
  hash = hashPassword,
  makeUserId = randomUUID,
  makeAuditId = randomUUID,
} = {}) {
  async function bootstrap({ email: emailInput, displayName: displayNameInput, password, passwordConfirmation }) {
    const email = canonicalizeEmail(emailInput)
    if (!email) {
      throw bootstrapError('Enter a valid email address.', 'INVALID_BOOTSTRAP_EMAIL', 422)
    }

    const displayName = typeof displayNameInput === 'string' ? displayNameInput.trim() : ''
    if (!displayName) {
      throw bootstrapError('Display name is required.', 'INVALID_BOOTSTRAP_DISPLAY_NAME', 422)
    }

    if (typeof password !== 'string' || password !== passwordConfirmation) {
      throw bootstrapError('Passwords do not match.', 'BOOTSTRAP_PASSWORD_MISMATCH', 422)
    }

    const passwordError = passwordPolicyError(password)
    if (passwordError) {
      throw bootstrapError(passwordError, 'INVALID_PASSWORD', 422)
    }

    const passwordHash = await hash(password)
    const userId = makeUserId()
    const auditId = makeAuditId()

    return integrityTransaction(async (transaction) => {
      const repository = createInitialAdminBootstrapRepository(transaction)
      const outcome = await repository.createInitialAdmin({
        userId,
        email,
        displayName,
        passwordHash,
        auditId,
      })
      if (outcome === 'already_completed') {
        throw bootstrapError(
          'Bootstrap is unavailable because a User already exists.',
          'BOOTSTRAP_ALREADY_COMPLETED',
          409,
        )
      }
      if (outcome === 'admin_role_missing') {
        throw bootstrapError(
          'The approved Admin Role is missing. Seed Roles through the separately approved process.',
          'BOOTSTRAP_ADMIN_ROLE_MISSING',
          503,
        )
      }
      if (outcome === 'admin_role_mismatch') {
        throw bootstrapError(
          'The existing Admin Role does not match the approved identity.',
          'BOOTSTRAP_ADMIN_ROLE_MISMATCH',
          503,
        )
      }
      if (outcome !== 'completed') {
        throw bootstrapError(
          'Bootstrap database operation failed.',
          'DATABASE_OPERATION_FAILED',
          503,
        )
      }

      return Object.freeze({ userId, email })
    })
  }

  return Object.freeze({ bootstrap })
}

export const initialAdminBootstrapService = createInitialAdminBootstrapService()
