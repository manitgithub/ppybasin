begin;

-- Water levels at which staff want this canal flagged. Set per drawing, in metres above mean sea level.
alter table public.canal_cross_sections
  add column if not exists warning_msl double precision,
  add column if not exists critical_msl double precision;

alter table public.canal_cross_sections drop constraint if exists canal_cross_sections_alert_order;
alter table public.canal_cross_sections add constraint canal_cross_sections_alert_order
  check (warning_msl is null or critical_msl is null or warning_msl < critical_msl);

comment on column public.canal_cross_sections.warning_msl is 'Water at or above this level is shown as warning.';
comment on column public.canal_cross_sections.critical_msl is 'Water at or above this level is shown as critical.';

commit;
