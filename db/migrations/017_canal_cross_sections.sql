begin;

-- One surveyed canal cross-section per station and survey year (Buddhist era).
-- Points keep their survey order: two points may share a distance (vertical wall).
create table if not exists public.canal_cross_sections (
  id bigserial primary key,
  device_id text not null references public.sensor_devices (device_id) on update cascade on delete restrict,
  survey_year smallint not null check (survey_year between 2400 and 2700),
  title text,
  surveyed_on date,
  points jsonb not null check (jsonb_typeof(points) = 'array' and jsonb_array_length(points) between 2 and 200),
  left_bank_msl double precision,
  right_bank_msl double precision,
  survey_water_msl double precision,
  sensor_mode text check (sensor_mode in ('distance', 'height')),
  sensor_reference_msl double precision,
  sensor_distance double precision,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint canal_cross_sections_device_year unique (device_id, survey_year)
);

comment on table public.canal_cross_sections is 'Surveyed canal cross-sections at sensor stations, elevations in metres above mean sea level.';
comment on column public.canal_cross_sections.points is '[{"distance": metres from left reference, "elevation": metres MSL}, ...]';
comment on column public.canal_cross_sections.sensor_mode is 'distance: reading is metres from sensor down to the water; height: reading is metres of water above the reference.';
comment on column public.canal_cross_sections.sensor_reference_msl is 'Elevation of the sensor face (distance mode) or the gauge zero (height mode).';

commit;
