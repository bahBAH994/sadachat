-- Apply once to an existing Sada Supabase project before deploying the client.
ALTER TABLE public.sada_gifts
  ADD COLUMN IF NOT EXISTS image_url TEXT,
  ADD COLUMN IF NOT EXISTS animation_url TEXT;

CREATE TABLE IF NOT EXISTS public.sada_room_gift_events (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES public.sada_rooms(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES public.sada_users(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES public.sada_users(id) ON DELETE CASCADE,
  coins BIGINT NOT NULL CHECK (coins > 0),
  pk_scored BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.sada_room_gift_events
  ADD COLUMN IF NOT EXISTS pk_scored BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_sada_room_gift_events_week
  ON public.sada_room_gift_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sada_room_gift_events_room
  ON public.sada_room_gift_events(room_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.sada_room_pk_rounds (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES public.sada_rooms(id) ON DELETE CASCADE,
  host_id TEXT NOT NULL REFERENCES public.sada_users(id) ON DELETE CASCADE,
  player_a_id TEXT NOT NULL REFERENCES public.sada_users(id) ON DELETE CASCADE,
  player_b_id TEXT NOT NULL REFERENCES public.sada_users(id) ON DELETE CASCADE,
  score_a BIGINT NOT NULL DEFAULT 0 CHECK (score_a >= 0),
  score_b BIGINT NOT NULL DEFAULT 0 CHECK (score_b >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'finished')),
  winner_id TEXT REFERENCES public.sada_users(id) ON DELETE SET NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (player_a_id <> player_b_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sada_room_pk_one_active
  ON public.sada_room_pk_rounds(room_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_sada_room_pk_end
  ON public.sada_room_pk_rounds(ends_at) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS public.sada_room_banner_messages (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES public.sada_rooms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.sada_users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  message TEXT NOT NULL CHECK (char_length(btrim(message)) BETWEEN 1 AND 120),
  color TEXT NOT NULL DEFAULT '#FCE9A6',
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sada_room_banner_expiry
  ON public.sada_room_banner_messages(room_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS public.sada_families (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 40),
  logo_url TEXT,
  owner_id TEXT NOT NULL REFERENCES public.sada_users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS public.sada_family_members (
  family_id TEXT NOT NULL REFERENCES public.sada_families(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL UNIQUE REFERENCES public.sada_users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (family_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_sada_family_members_family
  ON public.sada_family_members(family_id);

ALTER TABLE public.sada_room_gift_events
  ADD COLUMN IF NOT EXISTS family_id TEXT REFERENCES public.sada_families(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.sada_assign_gift_event_family()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  SELECT family_id INTO NEW.family_id
  FROM public.sada_family_members
  WHERE user_id = NEW.sender_id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS sada_room_gift_event_family ON public.sada_room_gift_events;
CREATE TRIGGER sada_room_gift_event_family
  BEFORE INSERT ON public.sada_room_gift_events
  FOR EACH ROW EXECUTE FUNCTION public.sada_assign_gift_event_family();

DROP FUNCTION IF EXISTS public.sada_record_room_pk_gift(TEXT, TEXT[], BIGINT);
CREATE OR REPLACE FUNCTION public.sada_record_room_pk_gift(
  p_room_id TEXT,
  p_sender_id TEXT,
  p_recipient_ids TEXT[]
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  caller_id TEXT := auth.uid()::TEXT;
BEGIN
  IF caller_id IS NULL OR caller_id <> p_sender_id THEN
    RAISE EXCEPTION 'لا يمكن تحديث نقاط تحدي PK لحساب آخر.';
  END IF;

  WITH eligible_gifts AS (
    UPDATE public.sada_room_gift_events AS event
    SET pk_scored = TRUE
    WHERE event.room_id = p_room_id
      AND event.sender_id = caller_id
      AND event.recipient_id = ANY(COALESCE(p_recipient_ids, ARRAY[]::TEXT[]))
      AND event.pk_scored = FALSE
      AND event.created_at >= NOW() - INTERVAL '1 minute'
      AND EXISTS (
        SELECT 1 FROM public.sada_room_pk_rounds AS active_round
        WHERE active_round.room_id = p_room_id
          AND active_round.status = 'active'
          AND active_round.ends_at > NOW()
      )
    RETURNING recipient_id, coins
  ), gift_scores AS (
    SELECT
      COALESCE(SUM(gift.coins) FILTER (
        WHERE gift.recipient_id = active_round.player_a_id
      ), 0)::BIGINT AS score_a,
      COALESCE(SUM(gift.coins) FILTER (
        WHERE gift.recipient_id = active_round.player_b_id
      ), 0)::BIGINT AS score_b
    FROM eligible_gifts AS gift
    CROSS JOIN LATERAL (
      SELECT player_a_id, player_b_id
      FROM public.sada_room_pk_rounds
      WHERE room_id = p_room_id AND status = 'active' AND ends_at > NOW()
      LIMIT 1
    ) AS active_round
  )
  UPDATE public.sada_room_pk_rounds AS round
  SET score_a = round.score_a + gift_scores.score_a,
      score_b = round.score_b + gift_scores.score_b
  FROM gift_scores
  WHERE round.room_id = p_room_id
    AND round.status = 'active'
    AND round.ends_at > NOW();
END;
$$;

CREATE OR REPLACE FUNCTION public.sada_finish_room_pk_round(p_round_id TEXT)
RETURNS VOID
LANGUAGE SQL
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
  UPDATE public.sada_room_pk_rounds AS round
  SET status = 'finished',
      winner_id = CASE
        WHEN round.score_a = round.score_b THEN NULL
        WHEN round.score_a > round.score_b THEN round.player_a_id
        ELSE round.player_b_id
      END
  WHERE round.id = p_round_id
    AND round.status = 'active'
    AND round.ends_at <= NOW()
    AND auth.uid() IS NOT NULL;
$$;

CREATE OR REPLACE VIEW public.sada_weekly_top_gifters AS
SELECT app_user.id AS user_id, app_user.display_name, app_user.avatar_url,
       SUM(events.coins)::BIGINT AS score
FROM public.sada_room_gift_events AS events
JOIN public.sada_users AS app_user ON app_user.id = events.sender_id
WHERE events.created_at >= date_trunc('week', NOW())
GROUP BY app_user.id, app_user.display_name, app_user.avatar_url
ORDER BY score DESC
LIMIT 100;

CREATE OR REPLACE VIEW public.sada_weekly_top_hosts AS
SELECT app_user.id AS user_id, app_user.display_name, app_user.avatar_url,
       SUM(events.coins)::BIGINT AS score
FROM public.sada_room_gift_events AS events
JOIN public.sada_users AS app_user ON app_user.id = events.recipient_id
WHERE app_user.is_host = TRUE
  AND events.created_at >= date_trunc('week', NOW())
GROUP BY app_user.id, app_user.display_name, app_user.avatar_url
ORDER BY score DESC
LIMIT 100;

CREATE OR REPLACE VIEW public.sada_weekly_top_rooms AS
WITH weekly_activity AS (
  SELECT room_id, SUM(coins)::BIGINT AS gift_coins
  FROM public.sada_room_gift_events
  WHERE created_at >= date_trunc('week', NOW())
  GROUP BY room_id
), weekly_messages AS (
  SELECT room_id, COUNT(*)::BIGINT AS message_count
  FROM public.sada_room_messages
  WHERE timestamp >= date_trunc('week', NOW())
  GROUP BY room_id
)
SELECT room.id AS room_id, room.title, room.host_name,
       COALESCE(activity.gift_coins, 0) + COALESCE(messages.message_count, 0) * 5 AS score
FROM public.sada_rooms AS room
LEFT JOIN weekly_activity AS activity ON activity.room_id = room.id
LEFT JOIN weekly_messages AS messages ON messages.room_id = room.id
WHERE COALESCE(activity.gift_coins, 0) > 0 OR COALESCE(messages.message_count, 0) > 0
ORDER BY score DESC
LIMIT 100;

CREATE OR REPLACE VIEW public.sada_weekly_families AS
WITH family_activity AS (
  SELECT family_id, SUM(coins)::BIGINT AS score
  FROM public.sada_room_gift_events
  WHERE family_id IS NOT NULL AND created_at >= date_trunc('week', NOW())
  GROUP BY family_id
)
SELECT family.id AS family_id, family.name, family.logo_url, family.owner_id,
       COUNT(DISTINCT member.user_id)::BIGINT AS member_count,
       COALESCE(activity.score, 0)::BIGINT AS score
FROM public.sada_families AS family
LEFT JOIN public.sada_family_members AS member ON member.family_id = family.id
LEFT JOIN family_activity AS activity ON activity.family_id = family.id
GROUP BY family.id, family.name, family.logo_url, family.owner_id, activity.score
ORDER BY score DESC;

ALTER TABLE public.sada_room_gift_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sada_room_pk_rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sada_room_banner_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sada_families ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sada_family_members ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.sada_room_gift_events, public.sada_room_pk_rounds,
  public.sada_room_banner_messages, public.sada_families, public.sada_family_members
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sada_room_gift_events, public.sada_room_pk_rounds,
  public.sada_room_banner_messages, public.sada_families, public.sada_family_members
  TO anon, authenticated, service_role;
GRANT INSERT ON public.sada_room_gift_events, public.sada_room_banner_messages,
  public.sada_families, public.sada_family_members TO authenticated, service_role;
GRANT DELETE ON public.sada_families, public.sada_family_members TO authenticated, service_role;
GRANT INSERT ON public.sada_room_pk_rounds TO authenticated, service_role;
GRANT SELECT ON public.sada_weekly_top_gifters, public.sada_weekly_top_hosts,
  public.sada_weekly_top_rooms, public.sada_weekly_families TO anon, authenticated, service_role;

DO $$
DECLARE tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'sada_room_gift_events', 'sada_room_pk_rounds', 'sada_room_banner_messages',
    'sada_families', 'sada_family_members'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "sada_full_access_%s" ON public.%I;', tbl, tbl);
  END LOOP;
END $$;

DROP POLICY IF EXISTS "sada_gift_events_read" ON public.sada_room_gift_events;
CREATE POLICY "sada_gift_events_read" ON public.sada_room_gift_events
  FOR SELECT TO anon, authenticated, service_role USING (TRUE);
DROP POLICY IF EXISTS "sada_gift_events_insert_own" ON public.sada_room_gift_events;
CREATE POLICY "sada_gift_events_insert_own" ON public.sada_room_gift_events
  FOR INSERT TO authenticated, service_role
  WITH CHECK (sender_id = auth.uid()::TEXT AND pk_scored = FALSE);

DROP POLICY IF EXISTS "sada_pk_rounds_read" ON public.sada_room_pk_rounds;
CREATE POLICY "sada_pk_rounds_read" ON public.sada_room_pk_rounds
  FOR SELECT TO anon, authenticated, service_role USING (TRUE);
DROP POLICY IF EXISTS "sada_pk_rounds_host_insert" ON public.sada_room_pk_rounds;
CREATE POLICY "sada_pk_rounds_host_insert" ON public.sada_room_pk_rounds
  FOR INSERT TO authenticated, service_role
  WITH CHECK (
    host_id = auth.uid()::TEXT
    AND EXISTS (
      SELECT 1 FROM public.sada_rooms
      WHERE id = room_id AND host_id = auth.uid()::TEXT
    )
  );

DROP POLICY IF EXISTS "sada_room_banners_read" ON public.sada_room_banner_messages;
CREATE POLICY "sada_room_banners_read" ON public.sada_room_banner_messages
  FOR SELECT TO anon, authenticated, service_role USING (TRUE);
DROP POLICY IF EXISTS "sada_room_banners_insert_own" ON public.sada_room_banner_messages;
CREATE POLICY "sada_room_banners_insert_own" ON public.sada_room_banner_messages
  FOR INSERT TO authenticated, service_role
  WITH CHECK (user_id = auth.uid()::TEXT);

DROP POLICY IF EXISTS "sada_families_read" ON public.sada_families;
CREATE POLICY "sada_families_read" ON public.sada_families
  FOR SELECT TO anon, authenticated, service_role USING (TRUE);
DROP POLICY IF EXISTS "sada_families_create_owner" ON public.sada_families;
CREATE POLICY "sada_families_create_owner" ON public.sada_families
  FOR INSERT TO authenticated, service_role
  WITH CHECK (owner_id = auth.uid()::TEXT);
DROP POLICY IF EXISTS "sada_families_delete_owner" ON public.sada_families;
CREATE POLICY "sada_families_delete_owner" ON public.sada_families
  FOR DELETE TO authenticated, service_role
  USING (owner_id = auth.uid()::TEXT);

DROP POLICY IF EXISTS "sada_family_members_read" ON public.sada_family_members;
CREATE POLICY "sada_family_members_read" ON public.sada_family_members
  FOR SELECT TO anon, authenticated, service_role USING (TRUE);
DROP POLICY IF EXISTS "sada_family_members_join_self" ON public.sada_family_members;
CREATE POLICY "sada_family_members_join_self" ON public.sada_family_members
  FOR INSERT TO authenticated, service_role
  WITH CHECK (user_id = auth.uid()::TEXT);
DROP POLICY IF EXISTS "sada_family_members_leave_self" ON public.sada_family_members;
CREATE POLICY "sada_family_members_leave_self" ON public.sada_family_members
  FOR DELETE TO authenticated, service_role
  USING (user_id = auth.uid()::TEXT);

REVOKE ALL ON FUNCTION public.sada_record_room_pk_gift(TEXT, TEXT, TEXT[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sada_finish_room_pk_round(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sada_record_room_pk_gift(TEXT, TEXT, TEXT[])
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sada_finish_room_pk_round(TEXT)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.sada_activate_svip(p_user_id TEXT, p_level SMALLINT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  caller_id TEXT := auth.uid()::TEXT;
  tier public.sada_svip_tiers%ROWTYPE;
  updated_user public.sada_users%ROWTYPE;
  membership_expires_at TIMESTAMPTZ;
BEGIN
  IF caller_id IS NULL OR caller_id <> p_user_id THEN
    RAISE EXCEPTION 'لا يمكن تفعيل عضوية SVIP لحساب آخر.';
  END IF;
  SELECT * INTO tier FROM public.sada_svip_tiers WHERE level = p_level FOR UPDATE;
  IF tier.level IS NULL THEN RAISE EXCEPTION 'مستوى SVIP غير صالح.'; END IF;

  membership_expires_at := greatest(
    coalesce((SELECT svip_expires_at FROM public.sada_users WHERE id = p_user_id), NOW()),
    NOW()
  ) + INTERVAL '30 days';

  UPDATE public.sada_users
  SET coins = coins - tier.price_coins,
      svip_level = tier.level,
      svip_expires_at = membership_expires_at,
      previous_permanent_frame_id = CASE
        WHEN temp_frame_expires_at > NOW() THEN previous_permanent_frame_id
        WHEN frame_id = 'frame_royal_30d' THEN COALESCE(previous_permanent_frame_id, 'frame_obsidian')
        ELSE frame_id
      END,
      frame_id = 'frame_royal_30d',
      unlocked_frames = CASE
        WHEN 'frame_royal_30d' = ANY(COALESCE(unlocked_frames, ARRAY[]::TEXT[]))
        THEN COALESCE(unlocked_frames, ARRAY[]::TEXT[])
        ELSE array_append(COALESCE(unlocked_frames, ARRAY[]::TEXT[]), 'frame_royal_30d')
      END,
      temp_frame_id = 'frame_royal_30d',
      temp_frame_expires_at = membership_expires_at,
      active_entry_id = 'entry_legendary_30d',
      active_entry_name = 'دخولية SVIP الأسطورية',
      temp_entry_expires_at = membership_expires_at,
      preferences = COALESCE(preferences, '{}'::JSONB) || '{"roomStealthMode":true}'::JSONB
  WHERE id = p_user_id AND coins >= tier.price_coins
  RETURNING * INTO updated_user;
  IF updated_user.id IS NULL THEN RAISE EXCEPTION 'رصيد الكوينز غير كافٍ.'; END IF;

  INSERT INTO public.sada_transactions (id, user_id, type, amount, currency, description, timestamp)
  VALUES (
    'tx_' || replace(gen_random_uuid()::TEXT, '-', ''),
    p_user_id, 'store_purchase', -tier.price_coins, 'coins',
    'تفعيل عضوية ' || tier.label || ' لمدة 30 يوماً', NOW()
  );
  RETURN jsonb_build_object(
    'coins', updated_user.coins,
    'svip_level', updated_user.svip_level,
    'svip_expires_at', updated_user.svip_expires_at
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.sada_activate_svip(TEXT, SMALLINT) TO authenticated;

DO $$
DECLARE tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'sada_room_gift_events', 'sada_room_pk_rounds', 'sada_room_banner_messages',
    'sada_families', 'sada_family_members'
  ]
  LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', tbl);
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END LOOP;
END $$;
