CREATE OR REPLACE FUNCTION public.sada_clear_room_chat(p_room_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  caller_email TEXT := lower(coalesce(auth.jwt() ->> 'email', ''));
  caller_id TEXT;
  caller_name TEXT;
  caller_level INTEGER;
  notice public.sada_room_messages%ROWTYPE;
BEGIN
  IF NOT public.sada_can_clear_room_chat(p_room_id) THEN
    RAISE EXCEPTION 'لا تملك صلاحية مسح دردشة هذه الغرفة.';
  END IF;

  SELECT id, display_name, level
  INTO caller_id, caller_name, caller_level
  FROM public.sada_users
  WHERE lower(email) = caller_email;

  DELETE FROM public.sada_room_messages
  WHERE room_id = p_room_id;

  UPDATE public.sada_rooms
  SET likes_count = 0
  WHERE id = p_room_id;

  INSERT INTO public.sada_room_messages (
    id,
    room_id,
    user_id,
    display_name,
    level,
    is_admin,
    text,
    type,
    timestamp
  )
  VALUES (
    'msg_' || replace(gen_random_uuid()::TEXT, '-', ''),
    p_room_id,
    caller_id,
    caller_name,
    caller_level,
    FALSE,
    'تم مسح الدردشة بواسطة الإدارة',
    'system',
    NOW()
  )
  RETURNING * INTO notice;

  RETURN to_jsonb(notice);
END;
$$;
