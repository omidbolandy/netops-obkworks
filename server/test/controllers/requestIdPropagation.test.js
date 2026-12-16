import assert from 'node:assert/strict'
import test from 'node:test'
import { createConnectionController } from '../../src/controllers/connectionController.js'
import { createDeviceController } from '../../src/controllers/deviceController.js'
import { createDeviceTypeController } from '../../src/controllers/deviceTypeController.js'
import { createInterfaceController } from '../../src/controllers/interfaceController.js'
import { createInterfaceIpAssignmentController } from '../../src/controllers/interfaceIpAssignmentController.js'
import { createInterfaceVlanMembershipController } from '../../src/controllers/interfaceVlanMembershipController.js'
import { createIpAddressController } from '../../src/controllers/ipAddressController.js'
import { createNetworkPrefixController } from '../../src/controllers/networkPrefixController.js'
import { createSiteController } from '../../src/controllers/siteController.js'
import { createUserManagementController } from '../../src/controllers/userManagementController.js'
import { createVlanController } from '../../src/controllers/vlanController.js'

const requestId = '00000000-0000-4000-8000-000000000010'
const resourceId = '00000000-0000-4000-8000-000000000001'
const actor = Object.freeze({
  userId: '00000000-0000-4000-8000-000000000002',
  role: 'admin',
})

const cases = [
  [createSiteController, 'createSite', { body: {} }],
  [createSiteController, 'updateSite', { params: { siteId: resourceId }, body: {} }],
  [createSiteController, 'deactivateSite', { params: { siteId: resourceId } }],
  [createConnectionController, 'createConnection', { body: {} }],
  [createConnectionController, 'updateConnection', { params: { connectionId: resourceId }, body: {} }],
  [createConnectionController, 'endConnection', { params: { connectionId: resourceId } }],
  [createDeviceTypeController, 'createDeviceType', { body: {} }],
  [createDeviceTypeController, 'updateDeviceType', { params: { deviceTypeId: resourceId }, body: {} }],
  [createDeviceTypeController, 'deactivateDeviceType', { params: { deviceTypeId: resourceId } }],
  [createDeviceController, 'createDevice', { body: {} }],
  [createDeviceController, 'updateDevice', { params: { deviceId: resourceId }, body: {} }],
  [createDeviceController, 'changeDeviceStatus', { params: { deviceId: resourceId }, body: {} }],
  [createInterfaceController, 'createInterface', { body: {} }],
  [createInterfaceController, 'updateInterface', { params: { interfaceId: resourceId }, body: {} }],
  [createInterfaceIpAssignmentController, 'createInterfaceIpAssignment', { body: {} }],
  [createInterfaceIpAssignmentController, 'releaseInterfaceIpAssignment', {
    params: { assignmentId: resourceId },
  }],
  [createNetworkPrefixController, 'createNetworkPrefix', { body: {} }],
  [createNetworkPrefixController, 'updateNetworkPrefix', { params: { prefixId: resourceId }, body: {} }],
  [createNetworkPrefixController, 'replaceNetworkPrefix', { params: { prefixId: resourceId }, body: {} }],
  [createNetworkPrefixController, 'retireNetworkPrefix', { params: { prefixId: resourceId } }],
  [createIpAddressController, 'createIpAddress', { body: {} }],
  [createIpAddressController, 'updateIpAddress', { params: { ipAddressId: resourceId }, body: {} }],
  [createVlanController, 'createVlan', { body: {} }],
  [createVlanController, 'updateVlan', { params: { vlanId: resourceId }, body: {} }],
  [createInterfaceVlanMembershipController, 'createInterfaceVlanMembership', { body: {} }],
  [createInterfaceVlanMembershipController, 'updateInterfaceVlanMembership', {
    params: { membershipId: resourceId },
    body: {},
  }],
  [createInterfaceVlanMembershipController, 'removeInterfaceVlanMembership', {
    params: { membershipId: resourceId },
  }],
  [createUserManagementController, 'createUser', { body: {} }],
  [createUserManagementController, 'updateUserProfile', { params: { userId: resourceId }, body: {} }],
]

for (const [createController, method, validated] of cases) {
  test(`${method} passes the server Request ID to its service`, async () => {
    let receivedArgs
    const service = {
      async [method](...args) {
        receivedArgs = args
        return { id: resourceId }
      },
    }
    const controller = createController(service)
    const response = {
      setHeader() {},
      status() { return this },
      json() { return this },
      end() { return this },
    }

    await controller[method]({
      auth: actor,
      requestId,
      validated: {
        params: {},
        body: {},
        ...validated,
      },
    }, response, (error) => { throw error })

    assert.equal(receivedArgs.at(-1), requestId)
  })
}
