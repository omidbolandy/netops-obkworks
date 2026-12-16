import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const migrationUrl = new URL(
  '../../src/database/migrations/20261207184000_add_inventory_name_uniqueness.sql',
  import.meta.url,
)
const migration = await readFile(migrationUrl, 'utf8')
const [upSection, downSection] = migration.split(/^-- migrate:down\s*$/m)

function compact(sql) {
  return sql.replace(/\s+/g, ' ').trim().toLowerCase()
}

test('adds case-sensitive composite Device and Interface unique indexes', () => {
  const sql = compact(upSection)

  assert.match(sql, /create unique index uq_devices_site_name on public\.devices \(site_id, name collate "c"\)/)
  assert.match(sql, /create unique index uq_interfaces_device_name on public\.interfaces \(device_id, name collate "c"\)/)
})

test('Down removes only the added indexes without cascading or changing data', () => {
  const sql = compact(downSection)

  assert.match(sql, /drop index public\.uq_interfaces_device_name/)
  assert.match(sql, /drop index public\.uq_devices_site_name/)
  assert.doesNotMatch(sql, /\bcascade\b|\bdrop table\b|\bdelete\b|\btruncate\b/)
})
