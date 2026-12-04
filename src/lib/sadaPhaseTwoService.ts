import { supabase } from './supabase';
import { genId } from './sadaCatalog';

export interface WeeklyLeader {
  id: string;
  name: string;
  avatarUrl?: string;
  subtitle?: string;
  score: number;
}

export interface WeeklyLeaderboards {
  gifters: WeeklyLeader[];
  hosts: WeeklyLeader[];
  rooms: WeeklyLeader[];
}

export interface SadaFamily {
  id: string;
  name: string;
  logoUrl: string | null;
  ownerId: string;
  memberCount: number;
  weeklyScore: number;
}

export interface RoomPkRound {
  id: string;
  roomId: string;
  hostId: string;
  playerAId: string;
  playerBId: string;
  scoreA: number;
  scoreB: number;
  status: 'active' | 'finished';
  winnerId: string | null;
  endsAt: string;
}

export interface RoomBannerMessage {
  id: string;
  roomId: string;
  userId: string;
  displayName: string;
  message: string;
  color: string;
  expiresAt: string;
}

function mapLeader(row: Record<string, unknown>, idKey: string, labelKey: string): WeeklyLeader {
  return {
    id: String(row[idKey]),
    name: String(row[labelKey] || ''),
    avatarUrl: typeof row.avatar_url === 'string' ? row.avatar_url : undefined,
    subtitle: typeof row.host_name === 'string' ? row.host_name : undefined,
    score: Number(row.score || 0),
  };
}

export async function getWeeklyLeaderboards(): Promise<WeeklyLeaderboards> {
  const [gifters, hosts, rooms] = await Promise.all([
    supabase.from('sada_weekly_top_gifters').select('*').order('score', { ascending: false }).limit(50),
    supabase.from('sada_weekly_top_hosts').select('*').order('score', { ascending: false }).limit(50),
    supabase.from('sada_weekly_top_rooms').select('*').order('score', { ascending: false }).limit(50),
  ]);
  for (const result of [gifters, hosts, rooms]) {
    if (result.error) throw new Error(result.error.message);
  }
  return {
    gifters: (gifters.data || []).map((row) =>
      mapLeader(row as Record<string, unknown>, 'user_id', 'display_name')
    ),
    hosts: (hosts.data || []).map((row) =>
      mapLeader(row as Record<string, unknown>, 'user_id', 'display_name')
    ),
    rooms: (rooms.data || []).map((row) =>
      mapLeader(row as Record<string, unknown>, 'room_id', 'title')
    ),
  };
}

export async function getWeeklyFamilies(): Promise<SadaFamily[]> {
  const { data, error } = await supabase
    .from('sada_weekly_families')
    .select('family_id, name, logo_url, owner_id, member_count, score')
    .order('score', { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  return (data || []).map((row) => ({
    id: String(row.family_id),
    name: String(row.name),
    logoUrl: typeof row.logo_url === 'string' ? row.logo_url : null,
    ownerId: String(row.owner_id),
    memberCount: Number(row.member_count || 0),
    weeklyScore: Number(row.score || 0),
  }));
}

export async function getMyFamily(userId: string): Promise<SadaFamily | null> {
  const { data, error } = await supabase
    .from('sada_family_members')
    .select('family:sada_families!inner(id, name, logo_url, owner_id)')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const family = data?.family as Record<string, unknown> | null;
  return family
    ? {
        id: String(family.id),
        name: String(family.name),
        logoUrl: typeof family.logo_url === 'string' ? family.logo_url : null,
        ownerId: String(family.owner_id),
        memberCount: 0,
        weeklyScore: 0,
      }
    : null;
}

export async function createFamily(input: {
  name: string;
  logoUrl?: string;
  ownerId: string;
}): Promise<void> {
  const name = input.name.trim();
  if (name.length < 2 || name.length > 40) throw new Error('يجب أن يكون اسم العائلة من حرفين إلى 40 حرفاً.');
  const familyId = genId('family');
  const { error: familyError } = await supabase.from('sada_families').insert({
    id: familyId,
    name,
    logo_url: input.logoUrl?.trim() || null,
    owner_id: input.ownerId,
  });
  if (familyError) throw new Error(familyError.message);
  const { error: memberError } = await supabase.from('sada_family_members').insert({
    family_id: familyId,
    user_id: input.ownerId,
    role: 'owner',
  });
  if (memberError) {
    const { error: rollbackError } = await supabase.from('sada_families').delete().eq('id', familyId);
    if (rollbackError) console.error('Unable to remove family after membership creation failed:', rollbackError);
    throw new Error(memberError.message);
  }
}

export async function joinFamily(familyId: string, userId: string): Promise<void> {
  const { error } = await supabase.from('sada_family_members').insert({
    family_id: familyId,
    user_id: userId,
    role: 'member',
  });
  if (error) throw new Error(error.message);
}

export async function leaveFamily(family: SadaFamily, userId: string): Promise<void> {
  if (family.ownerId === userId) {
    const { error } = await supabase.from('sada_families').delete().eq('id', family.id).eq('owner_id', userId);
    if (error) throw new Error(error.message);
    return;
  }
  const { error } = await supabase
    .from('sada_family_members')
    .delete()
    .eq('family_id', family.id)
    .eq('user_id', userId);
  if (error) throw new Error(error.message);
}

function mapPk(row: Record<string, unknown>): RoomPkRound {
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    hostId: String(row.host_id),
    playerAId: String(row.player_a_id),
    playerBId: String(row.player_b_id),
    scoreA: Number(row.score_a || 0),
    scoreB: Number(row.score_b || 0),
    status: row.status === 'finished' ? 'finished' : 'active',
    winnerId: typeof row.winner_id === 'string' ? row.winner_id : null,
    endsAt: String(row.ends_at),
  };
}

export async function getActiveRoomPk(roomId: string): Promise<RoomPkRound | null> {
  const { data, error } = await supabase
    .from('sada_room_pk_rounds')
    .select('*')
    .eq('room_id', roomId)
    .eq('status', 'active')
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) {
    const { data: recentlyFinished, error: previousError } = await supabase
      .from('sada_room_pk_rounds')
      .select('*')
      .eq('room_id', roomId)
      .eq('status', 'finished')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (previousError) throw new Error(previousError.message);
    if (!recentlyFinished) return null;
    const finishedRound = mapPk(recentlyFinished as Record<string, unknown>);
    return Date.now() - new Date(finishedRound.endsAt).getTime() <= 8_000
      ? finishedRound
      : null;
  }
  const round = mapPk(data as Record<string, unknown>);
  if (Date.now() < new Date(round.endsAt).getTime()) return round;
  const { error: finishError } = await supabase.rpc('sada_finish_room_pk_round', {
    p_round_id: round.id,
  });
  if (finishError) throw new Error(finishError.message);
  const { data: finished, error: finishedReadError } = await supabase
    .from('sada_room_pk_rounds')
    .select('*')
    .eq('id', round.id)
    .maybeSingle();
  if (finishedReadError) throw new Error(finishedReadError.message);
  return finished ? mapPk(finished as Record<string, unknown>) : round;
}

export async function startRoomPk(input: {
  roomId: string;
  hostId: string;
  playerAId: string;
  playerBId: string;
}): Promise<RoomPkRound> {
  if (input.playerAId === input.playerBId) throw new Error('اختر متسابقين مختلفين.');
  const { data: room, error: roomError } = await supabase
    .from('sada_rooms')
    .select('host_id, seats')
    .eq('id', input.roomId)
    .maybeSingle();
  if (roomError) throw new Error(roomError.message);
  if (!room || String(room.host_id) !== input.hostId) throw new Error('بدء التحدي متاح لمضيف الغرفة فقط.');
  const activeSpeakers = (Array.isArray(room.seats) ? room.seats : [])
    .map((seat) => seat as { userId?: string | null })
    .map((seat) => seat.userId)
    .filter((userId): userId is string => Boolean(userId));
  if (!activeSpeakers.includes(input.playerAId) || !activeSpeakers.includes(input.playerBId)) {
    throw new Error('يجب أن يكون المتسابقان جالسين على المايك.');
  }
  const existingRound = await getActiveRoomPk(input.roomId);
  if (existingRound?.status === 'active') throw new Error('يوجد تحدٍّ جارٍ بالفعل في هذه الغرفة.');
  const { data, error } = await supabase
    .from('sada_room_pk_rounds')
    .insert({
      id: genId('pk'),
      room_id: input.roomId,
      host_id: input.hostId,
      player_a_id: input.playerAId,
      player_b_id: input.playerBId,
      ends_at: new Date(Date.now() + 120_000).toISOString(),
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return mapPk(data as Record<string, unknown>);
}

export async function getActiveRoomBanner(roomId: string): Promise<RoomBannerMessage | null> {
  const { data, error } = await supabase
    .from('sada_room_banner_messages')
    .select('*')
    .eq('room_id', roomId)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data
    ? {
        id: String(data.id),
        roomId: String(data.room_id),
        userId: String(data.user_id),
        displayName: String(data.display_name),
        message: String(data.message),
        color: String(data.color),
        expiresAt: String(data.expires_at),
      }
    : null;
}

export async function sendRoomBanner(input: {
  roomId: string;
  userId: string;
  displayName: string;
  message: string;
  color: string;
}): Promise<{ coins: number; banner: RoomBannerMessage }> {
  const message = input.message.trim();
  if (message.length < 1 || message.length > 120) throw new Error('الرسالة يجب ألا تتجاوز 120 حرفاً.');
  const allowedColors = ['#FCE9A6', '#FCA5A5', '#93C5FD', '#86EFAC', '#F0ABFC'];
  const color = allowedColors.includes(input.color) ? input.color : allowedColors[0];
  const cost = 100;
  let updatedCoins: number | null = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const { data: profile, error: loadError } = await supabase
      .from('sada_users')
      .select('coins')
      .eq('id', input.userId)
      .maybeSingle();
    if (loadError) throw new Error(loadError.message);
    if (!profile) throw new Error('تعذّر العثور على حسابك.');
    const currentCoins = Number(profile.coins);
    if (currentCoins < cost) throw new Error('رصيد الكوينز غير كافٍ لإرسال الرسالة.');
    const { data: updatedUser, error: updateError } = await supabase
      .from('sada_users')
      .update({ coins: currentCoins - cost })
      .eq('id', input.userId)
      .eq('coins', currentCoins)
      .select('coins')
      .maybeSingle();
    if (updateError) throw new Error(updateError.message);
    if (updatedUser) {
      updatedCoins = Number(updatedUser.coins);
      break;
    }
  }
  if (updatedCoins === null) throw new Error('تغيّر رصيدك أثناء العملية؛ حاول مجدداً.');

  const banner: RoomBannerMessage = {
    id: genId('banner'),
    roomId: input.roomId,
    userId: input.userId,
    displayName: input.displayName,
    message,
    color,
    expiresAt: new Date(Date.now() + 10_000).toISOString(),
  };
  const { error: insertError } = await supabase.from('sada_room_banner_messages').insert({
    id: banner.id,
    room_id: input.roomId,
    user_id: input.userId,
    display_name: input.displayName,
    message,
    color,
    expires_at: banner.expiresAt,
  });
  if (insertError) {
    let refunded = false;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const { data: current, error: loadError } = await supabase
        .from('sada_users')
        .select('coins')
        .eq('id', input.userId)
        .maybeSingle();
      if (loadError || !current) {
        console.error('Unable to load wallet for a failed banner refund:', loadError);
        break;
      }
      const balance = Number(current.coins);
      const { data: updated, error: refundError } = await supabase
        .from('sada_users')
        .update({ coins: balance + cost })
        .eq('id', input.userId)
        .eq('coins', balance)
        .select('id')
        .maybeSingle();
      if (refundError) {
        console.error('Unable to refund coins after room banner failed:', refundError);
        break;
      }
      if (updated) {
        refunded = true;
        break;
      }
    }
    if (!refunded) {
      throw new Error(`${insertError.message} وتعذّر إعادة الكوينز تلقائياً؛ يرجى التواصل مع الدعم.`);
    }
    throw new Error(insertError.message);
  }
  return { coins: updatedCoins, banner };
}
