-- B9 (PRD §7.1): where the schedule data came from and when it was loaded.
-- One hand-written row (the check makes a second row impossible). The dates the
-- feed COVERS are not typed in here: feed.js reads them from calendar (min/max).
--
-- loaded_on: the original Amtrak download date is not recorded anywhere. The
-- data was copied into this Neon database on 2026-10-11 (restored from
-- Supabase), so that is the date we can stand behind, and the note says so.
-- Applied to Neon 2026-12-13. Safe to re-run.
create table if not exists feed_info (
  id int primary key check (id = 1),
  loaded_on date not null,
  source text not null,
  note text
);

insert into feed_info (id, loaded_on, source, note)
values (1, '2026-10-11', 'Amtrak GTFS',
        'Date the data was copied into this database (Neon); the original download date is not recorded.')
on conflict (id) do update
  set loaded_on = excluded.loaded_on, source = excluded.source, note = excluded.note;
