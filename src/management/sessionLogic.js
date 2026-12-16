export function getOtherSessions(sessions = []) {
  return sessions.filter((session) => session && session.isCurrent === false)
}

export function formatSessionTimestamp(value, locale) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return null

  return new Intl.DateTimeFormat(locale === 'fa' ? 'fa-IR' : 'en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

export function getRevocationResultKey(revokedCount) {
  return revokedCount > 0 ? 'sessionsRevokedCount' : 'noSessionsToRevoke'
}

export function canRevokeUserSessions(targetUserId, actorUserId) {
  return typeof targetUserId === 'string'
    && typeof actorUserId === 'string'
    && targetUserId.toLowerCase() !== actorUserId.toLowerCase()
}

export function getSessionViewState({ loading, error, sessions }) {
  if (loading) return 'loading'
  if (error) return 'error'
  return sessions.length === 0 ? 'empty' : 'ready'
}
