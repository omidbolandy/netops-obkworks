import { connectionService } from '../services/connectionService.js'

export function createConnectionController(service = connectionService) {
  async function listConnectionsPage(request, response, next) {
    try {
      const result = await service.listConnectionsPage(request.validated.query)
      response.status(200).json({
        connections: result.items,
        pagination: {
          limit: request.validated.query.limit,
          offset: request.validated.query.offset,
          total: result.total,
          hasMore: request.validated.query.offset + result.items.length < result.total,
        },
      })
    } catch (error) {
      next(error)
    }
  }

  async function listConnections(_request, response, next) {
    try {
      const connections = await service.listConnections()
      response.status(200).json({ connections })
    } catch (error) {
      next(error)
    }
  }

  async function getConnection(request, response, next) {
    try {
      const connection = await service.getConnection(
        request.validated.params.connectionId,
      )
      response.status(200).json({ connection })
    } catch (error) {
      next(error)
    }
  }

  async function createConnection(request, response, next) {
    try {
      const connection = await service.createConnection(
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(201).json({ connection })
    } catch (error) {
      next(error)
    }
  }

  async function updateConnection(request, response, next) {
    try {
      const connection = await service.updateConnection(
        request.validated.params.connectionId,
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ connection })
    } catch (error) {
      next(error)
    }
  }

  async function endConnection(request, response, next) {
    try {
      const connection = await service.endConnection(
        request.validated.params.connectionId,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ connection })
    } catch (error) {
      next(error)
    }
  }

  return Object.freeze({
    listConnections, listConnectionsPage,
    getConnection,
    createConnection,
    updateConnection,
    endConnection,
  })
}

export const connectionController = createConnectionController()
