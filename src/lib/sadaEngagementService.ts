import { supabase } from './supabase';

export interface DailyRewardsSnapshot {
  checked_in: boolean;
  streak_day: number;
  voice_seconds: number;
  sent_gift: boolean;
  missions: Array<{ mission_key: string }>;
  invited_today: boolean;
  referral_code: string | null;
  referral_count: number;
  referral_recharge_awarded: boolean;
}

export async function getDailyRewards(userId: string): Promise<DailyRewardsSnapshot> {
  const { data, error } = await supabase.rpc('sada_get_daily_rewards', {
    p_user_id: userId,
  });
  if (error) throw new Error(`تعذّر تحميل المكافآت اليومية: ${error.message}`);
  return data as DailyRewardsSnapshot;
}

export async function claimDailyCheckin(userId: string) {
  const { data, error } = await supabase.rpc('sada_claim_daily_checkin', {
    p_user_id: userId,
  });
  if (error) throw new Error(error.message);
  return data as { streak_day: number; coins: number; entry_days: number };
}

export async function claimDailyMission(userId: string, missionKey: string) {
  const { data, error } = await supabase.rpc('sada_claim_daily_mission', {
    p_user_id: userId,
    p_mission_key: missionKey,
  });
  if (error) throw new Error(error.message);
  return data as { coins: number };
}

export async function trackRoomMinute(userId: string, roomId: string) {
  const { error } = await supabase.rpc('sada_track_room_minute', {
    p_user_id: userId,
    p_room_id: roomId,
  });
  if (error) throw new Error(`تعذّر تسجيل وقت الغرفة: ${error.message}`);
}

export async function awardReferralSignup(userId: string, referrerId: string) {
  const { error } = await supabase.rpc('sada_award_referral_signup', {
    p_user_id: userId,
    p_referrer_id: referrerId,
  });
  if (error) throw new Error(`تعذّر تسجيل مكافأة الدعوة: ${error.message}`);
}
