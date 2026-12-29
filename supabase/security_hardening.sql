-- Усиление безопасности и производительности RLS в Supabase (smirnovbim.ru)

-- 1. Закрыть публичный RPC-доступ к SECURITY DEFINER триггерной функции
REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;

-- 2. Оптимизировать RLS-политики (InitPlan + роль authenticated) и добавить индексы user_id
ALTER POLICY "Ученик видит и меняет свой прогрес"
  ON public.course_progress
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

ALTER POLICY "Ученик видит свои доступы к курсам"
  ON public.enrollments
  TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE INDEX IF NOT EXISTS idx_course_progress_user_id ON public.course_progress (user_id);
CREATE INDEX IF NOT EXISTS idx_enrollments_user_id ON public.enrollments (user_id);

-- 3. Ужесточить валидацию публичной вставки в project_leads
ALTER POLICY "Allow public insert project_leads"
  ON public.project_leads
  TO anon, authenticated
  WITH CHECK (
    status = 'new'
    AND char_length(trim(coalesce(client_contact, ''))) BETWEEN 3 AND 200
    AND char_length(coalesce(client_name, '')) <= 200
    AND char_length(coalesce(obj_type, '')) <= 200
    AND char_length(coalesce(cad, '')) <= 200
    AND char_length(coalesce(area, '')) <= 100
    AND char_length(coalesce(power, '')) <= 100
    AND char_length(coalesce(stage, '')) <= 160
    AND char_length(coalesce(note, '')) <= 2500
    AND char_length(coalesce(summary, '')) <= 500
    AND char_length(coalesce(message, '')) <= 8000
    AND char_length(coalesce(source_url, '')) <= 500
    AND coalesce(cardinality(sections), 0) <= 12
  );
