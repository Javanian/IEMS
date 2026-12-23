-- Load this once, right after schema_prod.sql, when you build a new database.
--
-- schema_prod.sql already holds the result of the five migrations below, and each of them fails
-- when it runs again on top of it. The ledger rows let `node database/migrate.js` skip those
-- five and apply the rest.
INSERT INTO public.schema_migrations (filename, note)
VALUES
  ('20260510_sow_scheduling.sql', 'in schema_prod.sql'),
  ('20260513_create_timesheet_std_performance_view.sql', 'in schema_prod.sql'),
  ('20260701_add_ews_adoption_source.sql', 'in schema_prod.sql'),
  ('20260705_sow_verification_layer.sql', 'in schema_prod.sql'),
  ('20260706_ews_snapshot_upsert_per_date.sql', 'in schema_prod.sql');

-- 20260510_sow_scheduling.sql also adds two default shifts and five triggers that the dump lacks.
INSERT INTO public.shift_definition
  (shift_code, shift_name, start_time, end_time, crosses_midnight, default_capacity_hours)
VALUES
  ('SHIFT-1', 'Shift 1', '08:00', '17:00', false, 8),
  ('SHIFT-2', 'Shift 2', '20:00', '04:00', true, 8);

CREATE TRIGGER trg_shift_definition_updated_at
BEFORE UPDATE ON public.shift_definition
FOR EACH ROW EXECUTE FUNCTION public.set_sow_scheduling_updated_at();

CREATE TRIGGER trg_sow_schedule_batch_updated_at
BEFORE UPDATE ON public.sow_schedule_batch
FOR EACH ROW EXECUTE FUNCTION public.set_sow_scheduling_updated_at();

CREATE TRIGGER trg_sow_machine_capacity_updated_at
BEFORE UPDATE ON public.sow_machine_capacity
FOR EACH ROW EXECUTE FUNCTION public.set_sow_scheduling_updated_at();

CREATE TRIGGER trg_sow_overtime_request_updated_at
BEFORE UPDATE ON public.sow_overtime_request
FOR EACH ROW EXECUTE FUNCTION public.set_sow_scheduling_updated_at();

CREATE TRIGGER trg_sow_schedule_updated_at
BEFORE UPDATE ON public.sow_schedule
FOR EACH ROW EXECUTE FUNCTION public.set_sow_scheduling_updated_at();

-- The dump creates these views empty. REFRESH ... CONCURRENTLY, which the application uses,
-- only works on a view that was filled once.
REFRESH MATERIALIZED VIEW public."order";
REFRESH MATERIALIZED VIEW public.mv_order_remaining_hours;
REFRESH MATERIALIZED VIEW public.mv_order_plan_vs_actual;
REFRESH MATERIALIZED VIEW public.mv_order_activity_detail;
