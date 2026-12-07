ALTER TABLE public.sada_users
  ADD COLUMN IF NOT EXISTS equipped_chat_bubble TEXT;

ALTER TABLE public.sada_store_items
  ADD COLUMN IF NOT EXISTS text_color TEXT NOT NULL DEFAULT '#FFFFFF';

ALTER TABLE public.sada_store_items
  DROP CONSTRAINT IF EXISTS sada_store_items_category_check;
ALTER TABLE public.sada_store_items
  ADD CONSTRAINT sada_store_items_category_check
  CHECK (category IN ('frames', 'entrances', 'backgrounds', 'chat_bubble'));

CREATE OR REPLACE FUNCTION public.sada_clear_deleted_chat_bubble()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.category = 'chat_bubble' THEN
    UPDATE public.sada_users
    SET equipped_chat_bubble = NULL
    WHERE equipped_chat_bubble = OLD.asset_url;
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS sada_clear_deleted_chat_bubble ON public.sada_store_items;
CREATE TRIGGER sada_clear_deleted_chat_bubble
  AFTER DELETE ON public.sada_store_items
  FOR EACH ROW
  EXECUTE FUNCTION public.sada_clear_deleted_chat_bubble();

CREATE TABLE IF NOT EXISTS public.sada_mic_reactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  image_url TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.sada_mic_reactions ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.sada_mic_reactions TO anon, authenticated, service_role;
GRANT INSERT, UPDATE, DELETE ON public.sada_mic_reactions TO authenticated;

DROP POLICY IF EXISTS "sada_mic_reactions_read" ON public.sada_mic_reactions;
CREATE POLICY "sada_mic_reactions_read" ON public.sada_mic_reactions
  FOR SELECT TO anon, authenticated, service_role USING (TRUE);

DROP POLICY IF EXISTS "sada_mic_reactions_admin_insert" ON public.sada_mic_reactions;
CREATE POLICY "sada_mic_reactions_admin_insert" ON public.sada_mic_reactions
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.sada_users AS app_user
      WHERE app_user.id = auth.uid()::TEXT AND app_user.is_admin = TRUE
    )
  );

DROP POLICY IF EXISTS "sada_mic_reactions_admin_update" ON public.sada_mic_reactions;
CREATE POLICY "sada_mic_reactions_admin_update" ON public.sada_mic_reactions
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sada_users AS app_user
      WHERE app_user.id = auth.uid()::TEXT AND app_user.is_admin = TRUE
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.sada_users AS app_user
      WHERE app_user.id = auth.uid()::TEXT AND app_user.is_admin = TRUE
    )
  );

DROP POLICY IF EXISTS "sada_mic_reactions_admin_delete" ON public.sada_mic_reactions;
CREATE POLICY "sada_mic_reactions_admin_delete" ON public.sada_mic_reactions
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sada_users AS app_user
      WHERE app_user.id = auth.uid()::TEXT AND app_user.is_admin = TRUE
    )
  );

CREATE OR REPLACE FUNCTION public.sada_set_store_item_equipped(
  p_user_id TEXT,
  p_item_id TEXT,
  p_equipped BOOLEAN
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  caller_id TEXT := auth.uid()::TEXT;
  item_category TEXT;
BEGIN
  IF caller_id IS NULL OR caller_id <> p_user_id THEN
    RAISE EXCEPTION 'لا يمكن تعديل حقيبة مستخدم آخر.';
  END IF;

  SELECT item.category INTO item_category
  FROM public.sada_store_items AS item
  JOIN public.sada_user_store_items AS owned
    ON owned.item_id = item.id AND owned.user_id = p_user_id
  WHERE item.id = p_item_id
    AND (owned.expires_at IS NULL OR owned.expires_at > NOW());
  IF item_category IS NULL THEN
    RAISE EXCEPTION 'العنصر غير موجود في حقيبتك.';
  END IF;

  IF p_equipped THEN
    UPDATE public.sada_user_store_items AS owned
    SET is_equipped = FALSE
    FROM public.sada_store_items AS item
    WHERE owned.user_id = p_user_id
      AND owned.item_id = item.id
      AND item.category = item_category;
  END IF;

  UPDATE public.sada_user_store_items
  SET is_equipped = p_equipped
  WHERE user_id = p_user_id AND item_id = p_item_id;

  IF item_category = 'chat_bubble' THEN
    UPDATE public.sada_users
    SET equipped_chat_bubble = CASE
      WHEN p_equipped THEN (
        SELECT asset_url FROM public.sada_store_items WHERE id = p_item_id
      )
      ELSE NULL
    END
    WHERE id = p_user_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.sada_expire_store_items(p_user_id TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
BEGIN
  IF auth.uid() IS NULL OR auth.uid()::TEXT <> p_user_id THEN
    RAISE EXCEPTION 'لا يمكن تعديل حقيبة مستخدم آخر.';
  END IF;

  UPDATE public.sada_user_store_items
  SET is_equipped = FALSE
  WHERE user_id = p_user_id
    AND expires_at IS NOT NULL
    AND expires_at <= NOW()
    AND is_equipped = TRUE;

  UPDATE public.sada_users AS app_user
  SET equipped_chat_bubble = NULL
  WHERE app_user.id = p_user_id
    AND app_user.equipped_chat_bubble IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.sada_user_store_items AS owned
      JOIN public.sada_store_items AS item ON item.id = owned.item_id
      WHERE owned.user_id = p_user_id
        AND item.category = 'chat_bubble'
        AND item.asset_url = app_user.equipped_chat_bubble
        AND owned.is_equipped = TRUE
        AND (owned.expires_at IS NULL OR owned.expires_at > NOW())
    );
END;
$$;

REVOKE ALL ON FUNCTION public.sada_set_store_item_equipped(TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sada_expire_store_items(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sada_set_store_item_equipped(TEXT, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sada_expire_store_items(TEXT) TO authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
    AND NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'sada_mic_reactions'
    )
  THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.sada_mic_reactions';
  END IF;
END $$;
