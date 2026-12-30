import type { Circle } from './index.ts';
import { erasePlayer } from './leave.ts';

// Fold only for comparison. Preserve spelling and diacritics in accepted labels.
export function safeLabel(text: string) {
  if (!/[\p{L}\p{N}]/u.test(text) || /\p{Default_Ignorable_Code_Point}/u.test(text)) return false;
  const folded = text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/[0о]/gu, 'o')
    .replace(/[1і]/gu, 'i')
    .replace(/3/g, 'e')
    .replace(/[4а]/gu, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/с/gu, 'c')
    .replace(/е/gu, 'e')
    .replace(/х/gu, 'x');
  const joined = folded.replace(/[^\p{L}\p{N}]/gu, '');
  if (/nigg+[ae]|fagg+ot/.test(joined)) return false;
  const compact = joined.replace(/(.)\1+/gu, '$1');
  if (
    /fuck|shit|bitch|(?<!s)cunt|porn|kill?yourself|kill?urself|heilhitler|whitepower/.test(compact)
  )
    return false;
  return (
    !/(?:^|[^a-z])(?:kys|asshole|dickhead|slut|whore|nazi)(?:$|[^a-z])/.test(folded) &&
    !/^(?:admin|moderator|suport|fimbadmin|fimbsuport|deletedplayer|removedplayer)$/.test(compact)
  );
}

// A submitted answer must remain in exactly the same ballot position.
// Strip the name even from earlier results and after the next verdict.
export function removeMember(circle: Circle, id: string, now: number) {
  erasePlayer(circle, id, now, 'Removed player');
}
