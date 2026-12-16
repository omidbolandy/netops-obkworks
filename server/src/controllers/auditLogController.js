import { auditLogService } from '../services/auditLogService.js'

function preventCaching(response) {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('Pragma', 'no-cache')
}

export function createAuditLogController(service = auditLogService) {
  async function listAuditLogs(request, response, next) {
    preventCaching(response)
    try {
      const result = await service.listAuditLogs(request.validated.query)
      response.status(200).json(result)
    } catch (error) {
      next(error)
    }
  }

  async function getAuditLog(request, response, next) {
    preventCaching(response)
    try {
      const auditLog = await service.getAuditLog(request.validated.params.auditLogId)
      response.status(200).json({ auditLog })
    } catch (error) {
      next(error)
    }
  }

  return Object.freeze({ listAuditLogs, getAuditLog })
}

export const auditLogController = createAuditLogController()
