import { supabase } from './supabase';

export interface CpLink {
  id: string;
  user1_id: string;
  user2_id: string;
  cp_points: number;
  status: 'pending' | 'active';
  created_at: string;
  room_id?: string | null;
}

function isSamePair(link: CpLink, userA: string, userB: string): boolean {
  return (
    (link.user1_id === userA && link.user2_id === userB) ||
    (link.user1_id === userB && link.user2_id === userA)
  );
}

export async function getActiveCpLinksForUsers(userIds: string[]): Promise<CpLink[]> {
  const ids = Array.from(new Set(userIds.filter(Boolean)));
  if (ids.length === 0) return [];

  const [{ data: firstSide, error: firstError }, { data: secondSide, error: secondError }] =
    await Promise.all([
      supabase
        .from('sada_cp_links')
        .select('id, user1_id, user2_id, cp_points, status, created_at')
        .eq('status', 'active')
        .in('user1_id', ids),
      supabase
        .from('sada_cp_links')
        .select('id, user1_id, user2_id, cp_points, status, created_at')
        .eq('status', 'active')
        .in('user2_id', ids),
    ]);

  if (firstError) throw new Error(firstError.message);
  if (secondError) throw new Error(secondError.message);
  const links = [...(firstSide || []), ...(secondSide || [])] as CpLink[];
  return Array.from(new Map(links.map((link) => [link.id, link])).values());
}

export async function getActiveCpLinkForUser(userId: string): Promise<CpLink | null> {
  const links = await getActiveCpLinksForUsers([userId]);
  return links[0] || null;
}

export async function getPendingCpRequestsForUser(userId: string): Promise<CpLink[]> {
  const { data, error } = await supabase
    .from('sada_cp_links')
    .select('id, user1_id, user2_id, cp_points, status, created_at')
    .eq('user2_id', userId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data || []) as CpLink[];
}

export async function assertCpGiftAllowed(
  senderId: string,
  recipientIds: string[]
): Promise<void> {
  const recipients = Array.from(new Set(recipientIds.filter(Boolean)));
  if (recipients.length !== 1 || recipients[0] === senderId) {
    throw new Error('هدايا CP تُرسل إلى مستخدم واحد آخر في كل مرة.');
  }
  const recipientId = recipients[0];
  const activeLinks = await getActiveCpLinksForUsers([senderId, recipientId]);
  if (
    activeLinks.some((link) => !isSamePair(link, senderId, recipientId))
  ) {
    throw new Error('يجب فك ارتباط CP الحالي قبل إرسال هدية CP إلى مستخدم آخر.');
  }
}

export async function registerCpGift(
  senderId: string,
  recipientId: string,
  points: number,
  roomId: string
): Promise<CpLink> {
  const { data, error } = await supabase.rpc('sada_register_cp_gift', {
    p_sender_id: senderId,
    p_recipient_id: recipientId,
    p_points: points,
    p_room_id: roomId,
  });
  if (error) throw new Error(error.message);
  const link = (Array.isArray(data) ? data[0] : data) as CpLink | null;
  if (!link?.id) throw new Error('تعذّر تسجيل طلب أو نقاط ارتباط CP.');
  return link;
}

export async function respondToCpRequest(
  linkId: string,
  accept: boolean
): Promise<CpLink | null> {
  const { data, error } = await supabase.rpc('sada_respond_cp_request', {
    p_link_id: linkId,
    p_accept: accept,
  });
  if (error) throw new Error(error.message);
  const link = (Array.isArray(data) ? data[0] : data) as CpLink | null;
  return link?.id ? link : null;
}

export async function disconnectCpLink(linkId: string): Promise<void> {
  const { error } = await supabase.rpc('sada_disconnect_cp_link', {
    p_link_id: linkId,
  });
  if (error) throw new Error(error.message);
}
