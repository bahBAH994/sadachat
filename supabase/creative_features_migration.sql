-- Apply once after schema.sql in the Supabase SQL Editor.
ALTER TABLE public.sada_users
  ADD COLUMN IF NOT EXISTS referral_signup_awarded BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS referral_recharge_awarded BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE public.sada_users AS app_user
SET referral_signup_awarded = TRUE
WHERE app_user.referred_by IS NOT NULL;

UPDATE public.sada_users AS app_user
SET referral_recharge_awarded = TRUE
WHERE app_user.referred_by IS NOT NULL
  AND (
    EXISTS (
      SELECT 1 FROM public.sada_usdt_deposits AS deposit
      WHERE deposit.user_id = app_user.id AND deposit.status = 'approved'
    )
    OR EXISTS (
      SELECT 1 FROM public.sada_transactions AS transaction
      WHERE transaction.user_id = app_user.id
        AND transaction.type IN ('usdt_deposit', 'sham_cash_deposit', 'topup')
        AND transaction.amount > 0
    )
  );

ALTER TABLE public.sada_rooms
  ADD COLUMN IF NOT EXISTS likes_count BIGINT NOT NULL DEFAULT 0;

UPDATE public.sada_users
SET referral_code = 'REF-' || UPPER(
  SUBSTRING(REGEXP_REPLACE(id, '[^A-Za-z0-9]', '', 'g') FROM 1 FOR 12)
)
WHERE referral_code IS NULL OR BTRIM(referral_code) = '';

CREATE TABLE IF NOT EXISTS public.sada_daily_progress (
  user_id TEXT NOT NULL REFERENCES public.sada_users(id) ON DELETE CASCADE,
  activity_date DATE NOT NULL DEFAULT CURRENT_DATE,
  streak_day SMALLINT NOT NULL DEFAULT 0 CHECK (streak_day BETWEEN 0 AND 7),
  checked_in_at TIMESTAMPTZ,
  voice_seconds INTEGER NOT NULL DEFAULT 0,
  last_voice_ping_at TIMESTAMPTZ,
  sent_gift BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (user_id, activity_date)
);

CREATE TABLE IF NOT EXISTS public.sada_daily_mission_claims (
  user_id TEXT NOT NULL REFERENCES public.sada_users(id) ON DELETE CASCADE,
  activity_date DATE NOT NULL DEFAULT CURRENT_DATE,
  mission_key TEXT NOT NULL,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, activity_date, mission_key)
);

CREATE TABLE IF NOT EXISTS public.sada_room_treasures (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES public.sada_rooms(id) ON DELETE CASCADE,
  creator_id TEXT NOT NULL REFERENCES public.sada_users(id),
  total_coins BIGINT NOT NULL CHECK (total_coins > 0),
  remaining_coins BIGINT NOT NULL CHECK (remaining_coins >= 0),
  max_winners SMALLINT NOT NULL CHECK (max_winners IN (5, 10)),
  claims_count SMALLINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'finished', 'expired')),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sada_room_treasures_active
  ON public.sada_room_treasures(room_id) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS public.sada_room_treasure_claims (
  treasure_id TEXT NOT NULL REFERENCES public.sada_room_treasures(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.sada_users(id),
  coins_awarded BIGINT NOT NULL CHECK (coins_awarded > 0),
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (treasure_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.sada_room_like_taps (
  room_id TEXT NOT NULL REFERENCES public.sada_rooms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.sada_users(id) ON DELETE CASCADE,
  last_tapped_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (room_id, user_id)
);

ALTER TABLE public.sada_daily_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sada_daily_mission_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sada_room_treasures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sada_room_treasure_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sada_room_like_taps ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.sada_room_treasures, public.sada_room_treasure_claims
  TO authenticated, service_role;
GRANT SELECT ON public.sada_daily_progress, public.sada_daily_mission_claims
  TO authenticated, service_role;

DROP POLICY IF EXISTS "sada_treasures_read" ON public.sada_room_treasures;
CREATE POLICY "sada_treasures_read" ON public.sada_room_treasures
  FOR SELECT TO authenticated, service_role USING (TRUE);
DROP POLICY IF EXISTS "sada_treasure_claims_read" ON public.sada_room_treasure_claims;
CREATE POLICY "sada_treasure_claims_read" ON public.sada_room_treasure_claims
  FOR SELECT TO authenticated, service_role USING (TRUE);
DROP POLICY IF EXISTS "sada_daily_progress_read_own" ON public.sada_daily_progress;
CREATE POLICY "sada_daily_progress_read_own" ON public.sada_daily_progress
  FOR SELECT TO authenticated, service_role USING (user_id = auth.uid()::TEXT);
DROP POLICY IF EXISTS "sada_daily_mission_claims_read_own" ON public.sada_daily_mission_claims;
CREATE POLICY "sada_daily_mission_claims_read_own" ON public.sada_daily_mission_claims
  FOR SELECT TO authenticated, service_role USING (user_id = auth.uid()::TEXT);

CREATE OR REPLACE FUNCTION public.sada_award_referral_signup(
  p_user_id TEXT,
  p_referrer_id TEXT
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_new_user public.sada_users%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR auth.uid()::TEXT <> p_user_id THEN
    RAISE EXCEPTION 'غير مصرح بمكافأة الإحالة لهذا الحساب.';
  END IF;

  SELECT * INTO v_new_user
  FROM public.sada_users
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND OR v_new_user.referred_by IS DISTINCT FROM p_referrer_id THEN
    RAISE EXCEPTION 'بيانات الإحالة غير متطابقة.';
  END IF;
  IF p_user_id = p_referrer_id THEN
    RAISE EXCEPTION 'لا يمكن استخدام كود الدعوة الخاص بك.';
  END IF;

  IF v_new_user.referral_signup_awarded THEN
    RETURN 0;
  END IF;

  UPDATE public.sada_users
  SET coins = coins + 50,
      referral_count = referral_count + 1,
      referral_spins = referral_spins + 1,
      referral_signup_awarded = TRUE
  WHERE id = p_referrer_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'كود الدعوة لم يعد صالحاً.';
  END IF;

  INSERT INTO public.sada_transactions
    (id, user_id, type, amount, currency, description, timestamp)
  VALUES
    ('ref_signup_' || p_user_id, p_referrer_id, 'prize', 50, 'coins',
     'مكافأة دعوة عضو جديد', NOW())
  ON CONFLICT (id) DO NOTHING;

  RETURN 50;
END;
$$;

CREATE OR REPLACE FUNCTION public.sada_award_referral_recharge(
  p_user_id TEXT,
  p_recharged_coins BIGINT
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_user public.sada_users%ROWTYPE;
  v_bonus BIGINT;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.sada_users
    WHERE id = auth.uid()::TEXT AND is_admin = TRUE
  ) THEN
    RAISE EXCEPTION 'يتطلب صرف مكافأة الشحن صلاحية إدارية.';
  END IF;

  SELECT * INTO v_user FROM public.sada_users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND OR p_recharged_coins <= 0 THEN
    RAISE EXCEPTION 'بيانات الشحن غير صالحة.';
  END IF;
  IF v_user.referral_recharge_awarded OR v_user.referred_by IS NULL THEN
    RETURN 0;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.sada_usdt_deposits
    WHERE user_id = p_user_id AND status = 'approved'
      AND coins_credited = p_recharged_coins
  ) AND NOT EXISTS (
    SELECT 1 FROM public.sada_transactions
    WHERE user_id = p_user_id
      AND type IN ('usdt_deposit', 'sham_cash_deposit')
      AND currency = 'coins'
      AND amount = p_recharged_coins
  ) THEN
    RAISE EXCEPTION 'لا يوجد شحن معتمد يطابق مبلغ المكافأة.';
  END IF;

  v_bonus := GREATEST(1, ROUND(p_recharged_coins * 0.05)::BIGINT);
  UPDATE public.sada_users
  SET referral_recharge_awarded = TRUE
  WHERE id = p_user_id;

  IF v_bonus > 0 THEN
    UPDATE public.sada_users SET coins = coins + v_bonus WHERE id = v_user.referred_by;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'تعذّر العثور على صاحب كود الدعوة.';
    END IF;
    INSERT INTO public.sada_transactions
      (id, user_id, type, amount, currency, description, timestamp)
    VALUES
      ('ref_recharge_' || p_user_id, v_user.referred_by, 'prize', v_bonus, 'coins',
       'مكافأة 5% من أول شحن لصديقك', NOW())
    ON CONFLICT (id) DO NOTHING;
  END IF;

  RETURN v_bonus;
END;
$$;

CREATE OR REPLACE FUNCTION public.sada_get_daily_rewards(p_user_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_progress public.sada_daily_progress%ROWTYPE;
  v_streak SMALLINT := 0;
  v_yesterday DATE := CURRENT_DATE - 1;
  v_missions JSONB;
BEGIN
  IF auth.uid() IS NULL OR auth.uid()::TEXT <> p_user_id THEN
    RAISE EXCEPTION 'غير مصرح بعرض مكافآت هذا الحساب.';
  END IF;

  INSERT INTO public.sada_daily_progress (user_id, activity_date)
  VALUES (p_user_id, CURRENT_DATE)
  ON CONFLICT (user_id, activity_date) DO NOTHING;

  SELECT * INTO v_progress FROM public.sada_daily_progress
  WHERE user_id = p_user_id AND activity_date = CURRENT_DATE;
  SELECT streak_day INTO v_streak FROM public.sada_daily_progress
  WHERE user_id = p_user_id AND activity_date = v_yesterday AND checked_in_at IS NOT NULL;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('mission_key', c.mission_key)), '[]'::jsonb)
  INTO v_missions
  FROM public.sada_daily_mission_claims c
  WHERE c.user_id = p_user_id AND c.activity_date = CURRENT_DATE;

  RETURN jsonb_build_object(
    'checked_in', v_progress.checked_in_at IS NOT NULL,
    'streak_day', CASE
      WHEN v_progress.checked_in_at IS NOT NULL THEN v_progress.streak_day
      ELSE COALESCE(v_streak, 0)
    END,
    'invited_today', EXISTS (
      SELECT 1 FROM public.sada_users
      WHERE referred_by = p_user_id AND created_at >= CURRENT_DATE
        AND created_at < CURRENT_DATE + 1
    ),
    'voice_seconds', v_progress.voice_seconds,
    'sent_gift', v_progress.sent_gift,
    'missions', v_missions,
    'referral_code', (SELECT referral_code FROM public.sada_users WHERE id = p_user_id),
    'referral_count', (SELECT referral_count FROM public.sada_users WHERE id = p_user_id),
    'referral_recharge_awarded', (SELECT referral_recharge_awarded FROM public.sada_users WHERE id = p_user_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.sada_claim_daily_checkin(p_user_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_today public.sada_daily_progress%ROWTYPE;
  v_yesterday public.sada_daily_progress%ROWTYPE;
  v_day SMALLINT;
  v_coins BIGINT;
BEGIN
  IF auth.uid() IS NULL OR auth.uid()::TEXT <> p_user_id THEN
    RAISE EXCEPTION 'غير مصرح باستلام هذه المكافأة.';
  END IF;

  INSERT INTO public.sada_daily_progress (user_id, activity_date)
  VALUES (p_user_id, CURRENT_DATE)
  ON CONFLICT (user_id, activity_date) DO NOTHING;
  SELECT * INTO v_today FROM public.sada_daily_progress
  WHERE user_id = p_user_id AND activity_date = CURRENT_DATE FOR UPDATE;
  IF v_today.checked_in_at IS NOT NULL THEN
    RAISE EXCEPTION 'تم استلام مكافأة اليوم بالفعل.';
  END IF;

  SELECT * INTO v_yesterday FROM public.sada_daily_progress
  WHERE user_id = p_user_id AND activity_date = CURRENT_DATE - 1
    AND checked_in_at IS NOT NULL;
  IF FOUND THEN
    v_day := CASE WHEN v_yesterday.streak_day >= 7 THEN 1 ELSE v_yesterday.streak_day + 1 END;
  ELSE
    v_day := 1;
  END IF;
  v_coins := CASE WHEN v_day = 7 THEN 0 ELSE v_day * 10 END;

  UPDATE public.sada_daily_progress
  SET streak_day = v_day, checked_in_at = NOW()
  WHERE user_id = p_user_id AND activity_date = CURRENT_DATE;
  UPDATE public.sada_users
  SET coins = coins + v_coins,
      active_entry_id = CASE WHEN v_day = 7 THEN 'entry_legendary_30d' ELSE active_entry_id END,
      active_entry_name = CASE WHEN v_day = 7 THEN 'دخولية ملكية · 3 أيام' ELSE active_entry_name END,
      temp_entry_expires_at = CASE
        WHEN v_day = 7 THEN GREATEST(COALESCE(temp_entry_expires_at, NOW()), NOW()) + INTERVAL '3 days'
        ELSE temp_entry_expires_at
      END
  WHERE id = p_user_id;

  IF v_coins > 0 THEN
    INSERT INTO public.sada_transactions
      (id, user_id, type, amount, currency, description, timestamp)
    VALUES
      ('daily_checkin_' || p_user_id || '_' || CURRENT_DATE::TEXT,
       p_user_id, 'prize', v_coins, 'coins', 'مكافأة الحضور اليومي', NOW());
  END IF;

  RETURN jsonb_build_object('streak_day', v_day, 'coins', v_coins, 'entry_days', CASE WHEN v_day = 7 THEN 3 ELSE 0 END);
END;
$$;

CREATE OR REPLACE FUNCTION public.sada_claim_daily_mission(
  p_user_id TEXT,
  p_mission_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_reward BIGINT;
  v_complete BOOLEAN := FALSE;
BEGIN
  IF auth.uid() IS NULL OR auth.uid()::TEXT <> p_user_id THEN
    RAISE EXCEPTION 'غير مصرح باستلام هذه المكافأة.';
  END IF;

  IF p_mission_key = 'voice_15' THEN
    SELECT COALESCE(voice_seconds, 0) >= 900 INTO v_complete
    FROM public.sada_daily_progress
    WHERE user_id = p_user_id AND activity_date = CURRENT_DATE;
    v_reward := 15;
  ELSIF p_mission_key = 'first_gift' THEN
    SELECT COALESCE(sent_gift, FALSE) INTO v_complete
    FROM public.sada_daily_progress
    WHERE user_id = p_user_id AND activity_date = CURRENT_DATE;
    v_reward := 25;
  ELSIF p_mission_key = 'invite_friend' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.sada_users
      WHERE referred_by = p_user_id AND created_at >= CURRENT_DATE
        AND created_at < CURRENT_DATE + 1
    ) INTO v_complete;
    v_reward := 30;
  ELSE
    RAISE EXCEPTION 'المهمة غير معروفة.';
  END IF;
  IF NOT COALESCE(v_complete, FALSE) THEN
    RAISE EXCEPTION 'أكمل المهمة أولاً لاستلام مكافأتها.';
  END IF;

  INSERT INTO public.sada_daily_mission_claims (user_id, activity_date, mission_key)
  VALUES (p_user_id, CURRENT_DATE, p_mission_key)
  ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'تم استلام مكافأة هذه المهمة اليوم بالفعل.';
  END IF;

  UPDATE public.sada_users SET coins = coins + v_reward WHERE id = p_user_id;
  INSERT INTO public.sada_transactions
    (id, user_id, type, amount, currency, description, timestamp)
  VALUES
    ('daily_mission_' || p_user_id || '_' || CURRENT_DATE::TEXT || '_' || p_mission_key,
     p_user_id, 'prize', v_reward, 'coins', 'مكافأة مهمة يومية', NOW());
  RETURN jsonb_build_object('coins', v_reward);
END;
$$;

CREATE OR REPLACE FUNCTION public.sada_track_room_minute(p_user_id TEXT, p_room_id TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_seconds INTEGER;
BEGIN
  IF auth.uid() IS NULL OR auth.uid()::TEXT <> p_user_id THEN
    RAISE EXCEPTION 'غير مصرح بتسجيل نشاط هذا الحساب.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sada_rooms WHERE id = p_room_id AND is_active = TRUE) THEN
    RAISE EXCEPTION 'الغرفة غير متاحة.';
  END IF;

  INSERT INTO public.sada_daily_progress (user_id, activity_date, voice_seconds, last_voice_ping_at)
  VALUES (p_user_id, CURRENT_DATE, 60, NOW())
  ON CONFLICT (user_id, activity_date) DO UPDATE
  SET voice_seconds = public.sada_daily_progress.voice_seconds +
        CASE WHEN public.sada_daily_progress.last_voice_ping_at <= NOW() - INTERVAL '50 seconds' THEN 60 ELSE 0 END,
      last_voice_ping_at = CASE
        WHEN public.sada_daily_progress.last_voice_ping_at <= NOW() - INTERVAL '50 seconds' THEN NOW()
        ELSE public.sada_daily_progress.last_voice_ping_at
      END
  RETURNING voice_seconds INTO v_seconds;
  RETURN v_seconds;
END;
$$;

CREATE OR REPLACE FUNCTION public.sada_mark_daily_gift()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.type = 'gift_sent'
     AND NEW.amount < 0
     AND NEW.description NOT LIKE 'إطلاق صندوق كنز%' THEN
    INSERT INTO public.sada_daily_progress (user_id, activity_date, sent_gift)
    VALUES (NEW.user_id, CURRENT_DATE, TRUE)
    ON CONFLICT (user_id, activity_date) DO UPDATE SET sent_gift = TRUE;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.sada_award_first_recharge_referral()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.type IN ('usdt_deposit', 'sham_cash_deposit')
     AND NEW.currency = 'coins' AND NEW.amount > 0 THEN
    PERFORM public.sada_award_referral_recharge(NEW.user_id, NEW.amount);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sada_daily_gift_progress ON public.sada_transactions;
CREATE TRIGGER sada_daily_gift_progress
AFTER INSERT ON public.sada_transactions
FOR EACH ROW EXECUTE FUNCTION public.sada_mark_daily_gift();
DROP TRIGGER IF EXISTS sada_first_recharge_referral ON public.sada_transactions;
CREATE TRIGGER sada_first_recharge_referral
AFTER INSERT ON public.sada_transactions
FOR EACH ROW EXECUTE FUNCTION public.sada_award_first_recharge_referral();

CREATE OR REPLACE FUNCTION public.sada_create_room_treasure(
  p_room_id TEXT,
  p_creator_id TEXT,
  p_total_coins BIGINT,
  p_max_winners SMALLINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_id TEXT := 'treasure_' || gen_random_uuid()::TEXT;
  v_balance BIGINT;
  v_round public.sada_room_treasures%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR auth.uid()::TEXT <> p_creator_id THEN
    RAISE EXCEPTION 'غير مصرح بإطلاق صندوق الكنز.';
  END IF;
  IF p_total_coins < 100 OR p_total_coins > 50000 OR p_max_winners NOT IN (5, 10) THEN
    RAISE EXCEPTION 'قيمة الصندوق أو عدد الفائزين غير صالح.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sada_rooms WHERE id = p_room_id AND is_active = TRUE) THEN
    RAISE EXCEPTION 'الغرفة غير متاحة.';
  END IF;

  FOR v_round IN
    SELECT * FROM public.sada_room_treasures
    WHERE room_id = p_room_id AND status = 'open' AND ends_at <= NOW()
    FOR UPDATE
  LOOP
    UPDATE public.sada_room_treasures
    SET status = 'expired', remaining_coins = 0
    WHERE id = v_round.id;
    IF v_round.remaining_coins > 0 THEN
      UPDATE public.sada_users SET coins = coins + v_round.remaining_coins WHERE id = v_round.creator_id;
      INSERT INTO public.sada_transactions
        (id, user_id, type, amount, currency, description, timestamp)
      VALUES ('treasure_refund_' || v_round.id, v_round.creator_id, 'prize',
        v_round.remaining_coins, 'coins', 'استرداد رصيد صندوق كنز منتهي', NOW())
      ON CONFLICT (id) DO NOTHING;
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM public.sada_room_treasures WHERE room_id = p_room_id AND status = 'open') THEN
    RAISE EXCEPTION 'يوجد صندوق كنز نشط في الغرفة بالفعل.';
  END IF;

  UPDATE public.sada_users
  SET coins = coins - p_total_coins
  WHERE id = p_creator_id AND coins >= p_total_coins
  RETURNING coins INTO v_balance;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'رصيد الكوينز غير كافٍ لإطلاق الصندوق.';
  END IF;

  INSERT INTO public.sada_room_treasures
    (id, room_id, creator_id, total_coins, remaining_coins, max_winners,
     starts_at, ends_at)
  VALUES (v_id, p_room_id, p_creator_id, p_total_coins, p_total_coins,
    p_max_winners, NOW() + INTERVAL '3 seconds', NOW() + INTERVAL '45 seconds');
  INSERT INTO public.sada_transactions
    (id, user_id, type, amount, currency, description, timestamp)
  VALUES ('treasure_cost_' || v_id, p_creator_id, 'gift_sent', -p_total_coins,
    'coins', 'إطلاق صندوق كنز داخل الغرفة', NOW());

  RETURN jsonb_build_object(
    'id', v_id, 'room_id', p_room_id, 'creator_id', p_creator_id,
    'total_coins', p_total_coins, 'remaining_coins', p_total_coins,
    'max_winners', p_max_winners, 'claims_count', 0, 'status', 'open',
    'starts_at', NOW() + INTERVAL '3 seconds',
    'ends_at', NOW() + INTERVAL '45 seconds'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.sada_claim_room_treasure(
  p_treasure_id TEXT,
  p_user_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_round public.sada_room_treasures%ROWTYPE;
  v_slots INTEGER;
  v_min BIGINT;
  v_max BIGINT;
  v_award BIGINT;
  v_user public.sada_users%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR auth.uid()::TEXT <> p_user_id THEN
    RAISE EXCEPTION 'غير مصرح باستلام هذا الصندوق.';
  END IF;
  SELECT * INTO v_round FROM public.sada_room_treasures
  WHERE id = p_treasure_id FOR UPDATE;
  IF NOT FOUND OR v_round.status <> 'open' THEN
    RAISE EXCEPTION 'انتهت صلاحية صندوق الكنز.';
  END IF;
  IF NOW() < v_round.starts_at THEN
    RAISE EXCEPTION 'انتظر حتى يفتح صندوق الكنز.';
  END IF;
  IF NOW() >= v_round.ends_at THEN
    UPDATE public.sada_room_treasures
    SET status = 'expired', remaining_coins = 0 WHERE id = v_round.id;
    IF v_round.remaining_coins > 0 THEN
      UPDATE public.sada_users SET coins = coins + v_round.remaining_coins WHERE id = v_round.creator_id;
      INSERT INTO public.sada_transactions
        (id, user_id, type, amount, currency, description, timestamp)
      VALUES ('treasure_refund_' || v_round.id, v_round.creator_id,
        'prize', v_round.remaining_coins, 'coins', 'استرداد رصيد صندوق كنز منتهي', NOW())
      ON CONFLICT (id) DO NOTHING;
    END IF;
    RETURN jsonb_build_object('expired', TRUE);
  END IF;
  IF EXISTS (SELECT 1 FROM public.sada_room_treasure_claims WHERE treasure_id = p_treasure_id AND user_id = p_user_id) THEN
    RAISE EXCEPTION 'استلمت حصتك من هذا الصندوق بالفعل.';
  END IF;
  IF v_round.claims_count >= v_round.max_winners OR v_round.remaining_coins <= 0 THEN
    RAISE EXCEPTION 'اكتمل عدد الفائزين في هذا الصندوق.';
  END IF;

  v_slots := v_round.max_winners - v_round.claims_count;
  v_min := GREATEST(1, FLOOR(v_round.remaining_coins::NUMERIC / (v_slots * 2)));
  v_max := v_round.remaining_coins - (v_slots - 1);
  v_award := CASE WHEN v_slots = 1 THEN v_round.remaining_coins
    ELSE v_min + FLOOR(RANDOM() * (v_max - v_min + 1))::BIGINT END;
  SELECT * INTO v_user FROM public.sada_users WHERE id = p_user_id;

  INSERT INTO public.sada_room_treasure_claims (treasure_id, user_id, coins_awarded)
  VALUES (p_treasure_id, p_user_id, v_award);
  UPDATE public.sada_room_treasures
  SET claims_count = claims_count + 1,
      remaining_coins = remaining_coins - v_award,
      status = CASE WHEN claims_count + 1 >= max_winners OR remaining_coins - v_award <= 0
        THEN 'finished' ELSE status END
  WHERE id = p_treasure_id;
  UPDATE public.sada_users SET coins = coins + v_award WHERE id = p_user_id;
  INSERT INTO public.sada_transactions
    (id, user_id, type, amount, currency, description, timestamp)
  VALUES ('treasure_win_' || p_treasure_id || '_' || p_user_id,
    p_user_id, 'prize', v_award, 'coins', 'جائزة صندوق كنز الغرفة', NOW());

  RETURN jsonb_build_object(
    'coins', v_award, 'display_name', v_user.display_name,
    'claims_count', v_round.claims_count + 1,
    'max_winners', v_round.max_winners
  );
END;
$$;

DROP FUNCTION IF EXISTS public.sada_get_active_room_treasure(TEXT);
CREATE OR REPLACE FUNCTION public.sada_get_active_room_treasure(
  p_room_id TEXT,
  p_user_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_round public.sada_room_treasures%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR auth.uid()::TEXT <> p_user_id THEN
    RAISE EXCEPTION 'سجل الدخول لعرض صندوق الكنز.';
  END IF;
  FOR v_round IN
    SELECT * FROM public.sada_room_treasures
    WHERE room_id = p_room_id AND status = 'open' AND ends_at <= NOW()
    FOR UPDATE
  LOOP
    UPDATE public.sada_room_treasures
    SET status = 'expired', remaining_coins = 0
    WHERE id = v_round.id;
    IF v_round.remaining_coins > 0 THEN
      UPDATE public.sada_users SET coins = coins + v_round.remaining_coins WHERE id = v_round.creator_id;
      INSERT INTO public.sada_transactions
        (id, user_id, type, amount, currency, description, timestamp)
      VALUES ('treasure_refund_' || v_round.id, v_round.creator_id,
        'prize', v_round.remaining_coins, 'coins', 'استرداد رصيد صندوق كنز منتهي', NOW())
      ON CONFLICT (id) DO NOTHING;
    END IF;
  END LOOP;

  SELECT * INTO v_round FROM public.sada_room_treasures
  WHERE room_id = p_room_id AND status = 'open' AND ends_at > NOW()
  ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN to_jsonb(v_round);
END;
$$;

CREATE OR REPLACE FUNCTION public.sada_like_room(p_room_id TEXT, p_user_id TEXT)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_count BIGINT;
  v_tapped TIMESTAMPTZ;
BEGIN
  IF auth.uid() IS NULL OR auth.uid()::TEXT <> p_user_id THEN
    RAISE EXCEPTION 'سجل الدخول للإعجاب بالغرفة.';
  END IF;
  INSERT INTO public.sada_room_like_taps (room_id, user_id, last_tapped_at)
  VALUES (p_room_id, p_user_id, NOW())
  ON CONFLICT (room_id, user_id) DO UPDATE
  SET last_tapped_at = NOW()
  WHERE public.sada_room_like_taps.last_tapped_at <= NOW() - INTERVAL '700 milliseconds'
  RETURNING last_tapped_at INTO v_tapped;
  IF NOT FOUND THEN
    SELECT likes_count INTO v_count FROM public.sada_rooms WHERE id = p_room_id;
    RETURN COALESCE(v_count, 0);
  END IF;
  UPDATE public.sada_rooms SET likes_count = likes_count + 1
  WHERE id = p_room_id AND is_active = TRUE
  RETURNING likes_count INTO v_count;
  IF NOT FOUND THEN RAISE EXCEPTION 'الغرفة غير متاحة.'; END IF;
  RETURN v_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.sada_award_referral_signup(TEXT, TEXT),
  public.sada_award_referral_recharge(TEXT, BIGINT),
  public.sada_get_daily_rewards(TEXT),
  public.sada_claim_daily_checkin(TEXT),
  public.sada_claim_daily_mission(TEXT, TEXT),
  public.sada_track_room_minute(TEXT, TEXT),
  public.sada_create_room_treasure(TEXT, TEXT, BIGINT, SMALLINT),
  public.sada_claim_room_treasure(TEXT, TEXT),
  public.sada_get_active_room_treasure(TEXT, TEXT),
  public.sada_like_room(TEXT, TEXT)
  TO authenticated;
REVOKE ALL ON FUNCTION public.sada_award_referral_signup(TEXT, TEXT),
  public.sada_award_referral_recharge(TEXT, BIGINT),
  public.sada_get_daily_rewards(TEXT),
  public.sada_claim_daily_checkin(TEXT),
  public.sada_claim_daily_mission(TEXT, TEXT),
  public.sada_track_room_minute(TEXT, TEXT),
  public.sada_create_room_treasure(TEXT, TEXT, BIGINT, SMALLINT),
  public.sada_claim_room_treasure(TEXT, TEXT),
  public.sada_get_active_room_treasure(TEXT, TEXT),
  public.sada_like_room(TEXT, TEXT)
  FROM PUBLIC, anon;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
        AND tablename = 'sada_room_treasures'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.sada_room_treasures;
    END IF;
  END IF;
END $$;
