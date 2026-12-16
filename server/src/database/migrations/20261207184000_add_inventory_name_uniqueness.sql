-- migrate:up
-- PROPOSED — NOT EXECUTED.

CREATE UNIQUE INDEX uq_devices_site_name
  ON public.devices (site_id, name COLLATE "C");

CREATE UNIQUE INDEX uq_interfaces_device_name
  ON public.interfaces (device_id, name COLLATE "C");

-- migrate:down

DROP INDEX public.uq_interfaces_device_name;

DROP INDEX public.uq_devices_site_name;
