CREATE TABLE IF NOT EXISTS public.sada_cp_links (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  user1_id TEXT NOT NULL REFERENCES public.sada_users(id) ON DELETE CASCADE,
  user2_id TEXT NOT NULL REFERENCES public.sada_users(id) ON DELETE CASCADE,
  room_id TEXT REFERENCES public.sada_rooms(id) ON DELETE SET NULL,
  cp_points BIGINT NOT NULL DEFAULT 0 CHECK (cp_points >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT sada_cp_links_distinct_users CHECK (user1_id <> user2_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS sada_cp_links_active_user1_idx
  ON public.sada_cp_links (user1_id) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS sada_cp_links_active_user2_idx
  ON public.sada_cp_links (user2_id) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS sada_cp_links_active_user_pair_idx
  ON public.sada_cp_links (LEAST(user1_id, user2_id), GREATEST(user1_id, user2_id))
  WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS sada_cp_links_pending_user_pair_idx
  ON public.sada_cp_links (LEAST(user1_id, user2_id), GREATEST(user1_id, user2_id))
  WHERE status = 'pending';

ALTER TABLE public.sada_cp_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sada_cp_links FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sada_cp_links TO authenticated;

DROP POLICY IF EXISTS "sada_cp_links_read" ON public.sada_cp_links;
CREATE POLICY "sada_cp_links_read" ON public.sada_cp_links
  FOR SELECT TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND (
      status = 'active'
      OR user1_id = auth.uid()::TEXT
      OR user2_id = auth.uid()::TEXT
    )
  );

CREATE OR REPLACE FUNCTION public.sada_register_cp_gift(
  p_sender_id TEXT,
  p_recipient_id TEXT,
  p_points BIGINT,
  p_room_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_link public.sada_cp_links%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR auth.uid()::TEXT <> p_sender_id THEN
    RAISE EXCEPTION 'غير مصرح بتسجيل هدية CP لهذا المرسل.';
  END IF;
  IF p_sender_id = p_recipient_id OR p_points <= 0 THEN
    RAISE EXCEPTION 'بيانات هدية CP غير صالحة.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(participant_id, 0))
  FROM UNNEST(ARRAY[p_sender_id, p_recipient_id]) AS participants(participant_id)
  ORDER BY participant_id;

  SELECT * INTO v_link
  FROM public.sada_cp_links
  WHERE status = 'active'
    AND (
      (user1_id = p_sender_id AND user2_id = p_recipient_id)
      OR (user1_id = p_recipient_id AND user2_id = p_sender_id)
    )
  FOR UPDATE;

  IF FOUND THEN
    UPDATE public.sada_cp_links
    SET cp_points = cp_points + p_points
    WHERE id = v_link.id
    RETURNING * INTO v_link;
    RETURN TO_JSONB(v_link);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.sada_cp_links
    WHERE status = 'active'
      AND (
        user1_id IN (p_sender_id, p_recipient_id)
        OR user2_id IN (p_sender_id, p_recipient_id)
      )
  ) THEN
    RAISE EXCEPTION 'أحد الطرفين مرتبط بالفعل بمستخدم آخر.';
  END IF;

  SELECT * INTO v_link
  FROM public.sada_cp_links
  WHERE status = 'pending'
    AND (
      (user1_id = p_sender_id AND user2_id = p_recipient_id)
      OR (user1_id = p_recipient_id AND user2_id = p_sender_id)
    )
  LIMIT 1;

  IF FOUND THEN
    RETURN TO_JSONB(v_link);
  END IF;

  INSERT INTO public.sada_cp_links (user1_id, user2_id, room_id, cp_points, status)
  VALUES (p_sender_id, p_recipient_id, p_room_id, 0, 'pending')
  RETURNING * INTO v_link;
  RETURN TO_JSONB(v_link);
END;
$$;

CREATE OR REPLACE FUNCTION public.sada_respond_cp_request(
  p_link_id TEXT,
  p_accept BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_link public.sada_cp_links%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'يلزم تسجيل الدخول للرد على طلب CP.';
  END IF;

  SELECT * INTO v_link
  FROM public.sada_cp_links
  WHERE id = p_link_id
    AND user2_id = auth.uid()::TEXT
    AND status = 'pending';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'طلب الارتباط غير موجود أو لم يعد متاحاً.';
  END IF;
  IF p_accept THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(participant_id, 0))
    FROM UNNEST(ARRAY[v_link.user1_id, v_link.user2_id]) AS participants(participant_id)
    ORDER BY participant_id;
  END IF;

  SELECT * INTO v_link
  FROM public.sada_cp_links
  WHERE id = p_link_id
    AND user2_id = auth.uid()::TEXT
    AND status = 'pending'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'طلب الارتباط غير موجود أو لم يعد متاحاً.';
  END IF;

  IF NOT p_accept THEN
    DELETE FROM public.sada_cp_links WHERE id = v_link.id;
    RETURN NULL;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.sada_cp_links
    WHERE status = 'active'
      AND id <> v_link.id
      AND (
        user1_id IN (v_link.user1_id, v_link.user2_id)
        OR user2_id IN (v_link.user1_id, v_link.user2_id)
      )
  ) THEN
    RAISE EXCEPTION 'أحد الطرفين مرتبط بالفعل بمستخدم آخر.';
  END IF;

  UPDATE public.sada_cp_links
  SET status = 'active'
  WHERE id = v_link.id
  RETURNING * INTO v_link;
  RETURN TO_JSONB(v_link);
END;
$$;

CREATE OR REPLACE FUNCTION public.sada_disconnect_cp_link(p_link_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_link public.sada_cp_links%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'يلزم تسجيل الدخول لفك ارتباط CP.';
  END IF;
  SELECT * INTO v_link
  FROM public.sada_cp_links
  WHERE id = p_link_id
    AND status = 'active'
    AND (user1_id = auth.uid()::TEXT OR user2_id = auth.uid()::TEXT);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الارتباط غير موجود أو لا تملك صلاحية إنهائه.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(participant_id, 0))
  FROM UNNEST(ARRAY[v_link.user1_id, v_link.user2_id]) AS participants(participant_id)
  ORDER BY participant_id;
  SELECT * INTO v_link
  FROM public.sada_cp_links
  WHERE id = p_link_id
    AND status = 'active'
    AND (user1_id = auth.uid()::TEXT OR user2_id = auth.uid()::TEXT)
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الارتباط غير موجود أو لا تملك صلاحية إنهائه.';
  END IF;
  DELETE FROM public.sada_cp_links
  WHERE id = v_link.id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الارتباط غير موجود أو لا تملك صلاحية إنهائه.';
  END IF;
  RETURN TRUE;
END;
$$;

GRANT EXECUTE ON FUNCTION public.sada_register_cp_gift(TEXT, TEXT, BIGINT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sada_respond_cp_request(TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sada_disconnect_cp_link(TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.sada_register_cp_gift(TEXT, TEXT, BIGINT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sada_respond_cp_request(TEXT, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sada_disconnect_cp_link(TEXT) FROM PUBLIC, anon;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
    AND NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'sada_cp_links'
    )
  THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.sada_cp_links;
  END IF;
END $$;
