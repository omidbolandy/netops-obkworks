const allRoles = ['admin', 'network-engineer', 'viewer']

export const managementPages = [
  { path: 'dashboard', name: 'app-dashboard', titleKey: 'management.dashboard', sectionKey: 'overview', icon: 'LayoutDashboard' },
  { path: 'topology', name: 'app-topology', titleKey: 'management.topology', sectionKey: 'inventory', icon: 'Network' },
  { path: 'sites', name: 'app-sites', titleKey: 'management.sites', sectionKey: 'inventory', icon: 'MapPin' },
  { path: 'device-types', name: 'app-device-types', titleKey: 'management.deviceTypes', sectionKey: 'inventory', icon: 'Boxes' },
  { path: 'devices', name: 'app-devices', titleKey: 'management.devices', sectionKey: 'inventory', icon: 'Router' },
  { path: 'interfaces', name: 'app-interfaces', titleKey: 'management.interfaces', sectionKey: 'inventory', icon: 'EthernetPort' },
  { path: 'ipam', name: 'app-ipam', titleKey: 'management.ipam', sectionKey: 'inventory', icon: 'Globe' },
  { path: 'vlans', name: 'app-vlans', titleKey: 'management.vlans', sectionKey: 'inventory', icon: 'Tags' },
  { path: 'racks', name: 'app-racks', titleKey: 'management.racks', sectionKey: 'inventory', icon: 'Server' },
  { path: 'connections', name: 'app-connections', titleKey: 'management.connections', sectionKey: 'inventory', icon: 'Cable' },
  { path: 'reports', name: 'app-reports', titleKey: 'management.reports', sectionKey: 'operations', icon: 'ChartNoAxesColumn' },
  { path: 'sessions', name: 'app-sessions', titleKey: 'management.sessions', sectionKey: 'administration', icon: 'Clock3' },
  {
    path: 'users-roles',
    name: 'app-users-roles',
    titleKey: 'management.usersRoles',
    sectionKey: 'administration',
    icon: 'UsersRound',
    allowedRoles: ['admin'],
  },
  {
    path: 'audit-logs',
    name: 'app-audit-logs',
    titleKey: 'management.auditLogs',
    sectionKey: 'administration',
    icon: 'ClipboardList',
    allowedRoles: ['admin'],
  },
].map((page) => ({ ...page, allowedRoles: page.allowedRoles ?? allRoles }))

export const managementSectionIcons = Object.freeze({
  overview: 'Gauge',
  inventory: 'Boxes',
  operations: 'ChartNoAxesCombined',
  administration: 'Settings2',
  design: 'Palette',
})

export const managementPageKeys = Object.freeze({
  'app-dashboard': 'dashboard',
  'app-sites': 'sites',
  'app-device-types': 'deviceTypes',
  'app-devices': 'devices',
  'app-interfaces': 'interfaces',
  'app-ipam': 'ipam',
  'app-vlans': 'vlans',
  'app-racks': 'racks',
  'app-connections': 'connections',
  'app-topology': 'topology',
  'app-reports': 'reports',
  'app-sessions': 'sessions',
  'app-users-roles': 'usersRoles',
  'app-audit-logs': 'auditLogs',
  'app-not-found': 'notFound',
})
