-- Project Work Category + optional per-project default HSN/SAC.
--
-- Two additive, nullable columns on public.projects. No default, no backfill,
-- no change to existing rows, RLS, triggers or the existing work_type column
-- (which keeps driving the quantity rules and filters).
--
--   work_category  Internal classification shown as muted text under the
--                  project name (e.g. "Job Work + Powder Coating"). Stores the
--                  label itself so renaming an entry in the Settings list never
--                  breaks old rows. Never printed on customer-facing documents.
--   default_hsn    Optional per-project override of the company default HSN/SAC
--                  pre-filled on NEW invoice/quotation lines. Existing invoices
--                  keep their own codes.
--
-- The currently deployed frontend ignores both columns. The new frontend selects
-- them, so apply this migration BEFORE deploying it.

alter table public.projects
  add column if not exists work_category text,
  add column if not exists default_hsn text;

alter table public.projects
  add constraint projects_work_category_len check (work_category is null or char_length(work_category) <= 80),
  add constraint projects_default_hsn_len check (default_hsn is null or char_length(default_hsn) <= 20);

comment on column public.projects.work_category is 'Internal work category label (configurable list in company settings). Not customer-facing.';
comment on column public.projects.default_hsn is 'Optional project-level default HSN/SAC for new document lines; overrides the company default.';
