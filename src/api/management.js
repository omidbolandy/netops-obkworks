import { apiClient } from './client.js'

export function createManagementApi(client = apiClient) {
  return Object.freeze({
    get(path, params) {
      return client.get(path, params ? { params } : undefined)
    },
    post(path, body) {
      return client.post(path, body)
    },
    patch(path, body) {
      return client.patch(path, body)
    },
    delete(path, body = {}) {
      return client.delete(path, { data: body })
    },
  })
}

export const managementApi = createManagementApi()
