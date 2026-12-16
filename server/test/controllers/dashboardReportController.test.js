import assert from 'node:assert/strict'
import test from 'node:test'
import { createDashboardReportController } from '../../src/controllers/dashboardReportController.js'

function responseCapture() {
  return {
    statusCode: undefined,
    body: undefined,
    status(code) {
      this.statusCode = code
      return this
    },
    json(body) {
      this.body = body
      return this
    },
  }
}

test('wraps Dashboard and report payloads in the standard success envelope', async () => {
  const service = {
    async getDashboardSummary() {
      return { sites: { total: 1 } }
    },
    async getReport(report) {
      return { [report]: [], pagination: { limit: 50, offset: 0, total: 0 } }
    },
  }
  const controller = createDashboardReportController(service)
  const dashboardResponse = responseCapture()
  await controller.getDashboardSummary(
    { validated: { query: { siteId: undefined } } },
    dashboardResponse,
    assert.fail,
  )
  assert.equal(dashboardResponse.statusCode, 200)
  assert.deepEqual(dashboardResponse.body, {
    status: 'ok',
    data: { dashboard: { sites: { total: 1 } } },
  })

  const reportResponse = responseCapture()
  await controller.getSites(
    { validated: { query: { limit: 50, offset: 0 } } },
    reportResponse,
    assert.fail,
  )
  assert.equal(reportResponse.statusCode, 200)
  assert.deepEqual(reportResponse.body, {
    status: 'ok',
    data: { sites: [], pagination: { limit: 50, offset: 0, total: 0 } },
  })
})
