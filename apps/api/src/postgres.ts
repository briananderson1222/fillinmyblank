import { createHash } from 'node:crypto';
import type { Contact, ContactReport, HomeFeed, Provider } from '@fimb/contracts';
import {
  bucket,
  contactCase,
  groupCase,
  limited,
  quotas,
  memberTarget,
  type Moderation,
} from './safety/model.ts';
import { ban, confirmSeat, fileReport, recheck, shared, splitGroups } from './safety/postgres.ts';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { giftSource } from './shop/gifts.ts';
import { accessiblePacks } from './shop/catalog.ts';
import { activeProductsSql, productIds } from './shop/postgres.ts';
import { deleteProfile } from './social/delete.ts';
import { activityBatch } from './activity/events.ts';
import type { GameEvent } from './events.ts';
import type { FriendCommand, Store } from './store.ts';
import {
  SocialError,
  type Actor,
  type Clock,
  type Group,
  type GroupRoster,
  type Membership,
  type Relation,
  admit,
  authenticated,
  changeGroup,
  changeSettings,
  contacts,
  feed,
  human,
  info,
  missing,
  newGroup,
  prepareAdmission,
  random,
  transition,
} from './social/model.ts';

export type RecordEvents = (tx: PoolClient, facts: GameEvent[]) => Promise<void>;
// Only consenting current members. One bounded projection, no per-seat requests.
const looks = `CASE WHEN c.mode='friends' AND c.state->'players' @> '[{"shareStyle":true}]'::jsonb THEN (
  SELECT jsonb_object_agg(w.player_id,jsonb_strip_nulls(jsonb_build_object('companion',w.avatar,'frame',w.card_back)))
  FROM jsonb_array_elements(c.state->'players') member
  JOIN shop_wallet w ON w.player_id=(member->>'id')::uuid
  WHERE member @> '{"shareStyle":true}'::jsonb AND (w.avatar IS NOT NULL OR w.card_back IS NOT NULL)
) END AS looks`;
const metadata = 'c.id,c.title,c.mode,c.invite,c.expires::float8 AS expires';
const fields = `${metadata},c.state AS circle`;
const signIns = `s.provider, CASE WHEN s.provider IS NOT NULL THEN
  ARRAY(SELECT provider FROM identities WHERE player=s.player ORDER BY provider) END AS providers`;
type SignIns = { provider: Provider | null; providers: Provider[] | null };
type PrivateProfile = Pick<Actor, 'id' | 'name' | 'practice' | 'avatar' | 'requests'> & SignIns;
function methods(row: SignIns) {
  return row.provider && row.providers ? { provider: row.provider, providers: row.providers } : {};
}
const actorSql =
  'SELECT p.id,p.name,p.requests,p.practice,p.avatar FROM sessions s JOIN players p ON p.id=s.player WHERE s.digest=$1';

// Both guest statements bind the circle ID at $1 and the profile and session
// at $4–$7. Postgres checks foreign keys at the end of the statement.
const guestWrites = `profile AS (
  INSERT INTO players(id,name,practice) VALUES ($4,$5,$6)
), login AS (
  INSERT INTO sessions(digest,player,home) VALUES ($7,$4,$1)
)
INSERT INTO memberships(player,circle) VALUES ($4,$1)`;
const appendMember = `UPDATE circles SET state=jsonb_insert(
  jsonb_insert(state,'{players,-1}',$2,true),'{seats,-1}',$3,true)
  WHERE id=$1`;

// All reads use bound values. Keep BEGIN, COMMIT and rollback visible to the query budget.
export function postgres(pool: Pool, countQuery?: () => void, record?: RecordEvents): Store {
  function query<T extends QueryResultRow>(
    db: Pool | PoolClient,
    sql: string,
    values: unknown[] = [],
  ) {
    countQuery?.();
    return db.query<T>(sql, values).then((r) => r.rows);
  }
  async function transaction<T>(work: (tx: PoolClient) => Promise<T>) {
    const tx = await pool.connect();
    try {
      await query(tx, 'BEGIN');
      const result = await work(tx);
      await query(tx, 'COMMIT');
      return result;
    } catch (error) {
      await query(tx, 'ROLLBACK');
      throw error;
    } finally {
      tx.release();
    }
  }
  async function actor(db: Pool | PoolClient, digest: string, lock = false) {
    return human(
      (await query<Actor>(db, actorSql + (lock ? ' FOR NO KEY UPDATE OF p' : ''), [digest]))[0],
    );
  }
  function lookup(
    db: Pool | PoolClient,
    digest: string,
    id?: string,
    lock = false,
    dealAt?: number,
  ) {
    return lookupMember<Membership & { products?: string[] }>(
      db,
      digest,
      id,
      lock,
      `${fields},${looks}`,
      dealAt,
    );
  }
  function lookupRoster(db: Pool | PoolClient, digest: string, id: string, lock: boolean) {
    return lookupMember<GroupRoster & { player: string }>(
      db,
      digest,
      id,
      lock,
      `${metadata},jsonb_build_object('players',c.state->'players') AS circle`,
    );
  }
  async function lookupMember<T extends GroupRoster & { player: string }>(
    db: Pool | PoolClient,
    digest: string,
    id: string | undefined,
    lock: boolean,
    projection: string,
    dealAt?: number,
  ) {
    // Include the bounded entitlement projection only for new deals. Reads,
    // answers and passes do not need to consult the purchase ledger.
    const deals = dealAt !== undefined;
    const [row] = await query<T>(
      db,
      `
      SELECT ${projection},s.player
      ${deals ? `,CASE WHEN c.mode='friends' AND NOT c.state ? 'bots' THEN ARRAY(${activeProductsSql('circle')}) END AS products` : ''}
      FROM sessions s
      JOIN memberships m ON m.player=s.player AND m.circle=${deals ? 'coalesce($2::uuid,s.home)' : id ? '$2' : 's.home'}
      JOIN circles c ON c.id=m.circle
      WHERE s.digest=$1 ${id ? "AND NOT c.state ? 'bots'" : ''}
      ${lock ? 'FOR UPDATE OF c' : ''}`,
      deals ? [digest, id, productIds, dealAt] : id ? [digest, id] : [digest],
    );
    // A waiting SELECT can see the old membership alongside the newly locked state.
    if (!row?.circle.players.some((p) => p.id === row.player)) {
      await actor(db, digest);
      return missing();
    }
    return row;
  }
  async function relationship(
    tx: PoolClient,
    digest: string,
    edit: FriendCommand | ContactReport,
    clock: Clock,
    command?: Moderation,
  ) {
    const requesting = 'codeHash' in edit;
    const lookup = requesting ? edit.codeHash : edit.playerId;
    // Lock endpoints in the same order even for simultaneous opposite requests.
    const rows = await query<Actor & { me: boolean; valid: boolean; until: number }>(
      tx,
      `
          SELECT p.id,p.name,p.practice,p.requests,p.id=s.player AS me,p.friend_until::float8 AS until,
          ${requesting ? 'p.friend_hash=$2' : 'true'} AS valid FROM sessions s
          JOIN players p ON p.id IN (s.player,${requesting ? '(SELECT id FROM players WHERE friend_hash=$2)' : '$2'}) WHERE s.digest=$1 ORDER BY p.id FOR NO KEY UPDATE OF p`,
      [digest, lookup],
    );
    const me = human(rows.find((p) => p.me));
    const target = rows.find((p) => !p.me);
    if (!target || (requesting && (!target.valid || target.until <= clock()))) return missing();
    const playerId = target.id;
    const ids = [me.id, playerId].sort();
    if ('action' in edit && edit.action === 'decline') {
      const column = ids[0] === me.id ? 'to_low' : 'to_high';
      const [cleared] = await query(
        tx,
        `UPDATE friendships SET ${column}=NULL
        WHERE low_id=$1 AND high_id=$2 AND ${column}=(SELECT invite FROM circles WHERE id=$3) RETURNING 1`,
        [...ids, edit.offer],
      );
      if (!cleared) return missing();
      return;
    }
    const [current] = await query<Relation>(
      tx,
      'SELECT actor,status FROM friendships WHERE low_id=$1 AND high_id=$2',
      ids,
    );
    if ('reason' in edit) {
      await recheck(tx, digest, me.id);
      return fileReport(tx, contactCase(me.id, target, current, edit.reason, clock()));
    }
    const next =
      command?.action === 'remove' ? undefined : transition(me.id, target, edit.action, current);
    if (edit.action === 'block' || command) {
      const groups = await shared(
        tx,
        me.id,
        playerId,
        command?.action === 'remove' ? command.circleId : undefined,
      );
      await recheck(tx, digest, me.id);
      const now = clock();
      if (command) {
        const group = confirmSeat(groups, me.id, command, playerId);
        if (command.action === 'remove') return ban(tx, group, playerId, now);
      }
      await splitGroups(tx, groups, me.id, playerId, now);
    }
    if (next)
      await query(
        tx,
        `INSERT INTO friendships(low_id,high_id,actor,status) VALUES ($1,$2,$3,$4)
          ON CONFLICT (low_id,high_id) DO UPDATE SET actor=$3,status=$4,to_low=NULL,to_high=NULL,
          anonymous_block=CASE WHEN $4='mutual' OR friendships.anonymous_block=$3 THEN friendships.anonymous_block END,
          block_ref=CASE WHEN $4='mutual' OR friendships.anonymous_block=$3 THEN friendships.block_ref END`,
        [...ids, next.actor, next.status],
      );
    else await query(tx, 'DELETE FROM friendships WHERE low_id=$1 AND high_id=$2', ids);
  }
  return {
    async enter(entry, clock) {
      const { guest, session, offer, friends } = entry;
      const newcomer = guest
        ? { id: random.id(), name: guest.name, requests: true, practice: !!guest.practice }
        : undefined;
      // A new guest starting alone has no existing members, grants or offers to lock.
      if (newcomer && !entry.invite && !offer && !friends) {
        const now = clock();
        const row = admit(newGroup(entry, now), entry, newcomer, now);
        await query(
          pool,
          `WITH game AS (
            INSERT INTO circles(id,title,state,invite,expires) VALUES ($1,$2,$3,$8,$9)
          ), ${guestWrites}`,
          [
            row.id,
            row.title,
            row.circle,
            newcomer.id,
            newcomer.name,
            newcomer.practice,
            session,
            row.invite,
            row.expires,
          ],
        );
        return info(row, newcomer.id, now);
      }
      return transaction(async (tx) => {
        const player = newcomer ?? (await actor(tx, session, true));
        // The actor lock serializes removal and blocks. A sender can still
        // replace an offer, so require successful consumption before commit.
        let invite = entry.invite;
        if (offer) {
          const [pending] = await query<{ invite: string }>(
            tx,
            `SELECT c.invite FROM circles c
            JOIN friendships f ON ((f.low_id=$1 AND f.to_low=c.invite) OR (f.high_id=$1 AND f.to_high=c.invite))
            WHERE c.id=$2 AND f.status='friends'`,
            [player.id, offer],
          );
          if (!pending) return missing();
          invite = pending.invite;
        }
        const existing = invite
          ? (
              await query<GroupRoster>(
                tx,
                `SELECT ${metadata},jsonb_strip_nulls(jsonb_build_object(
                  'players',c.state->'players','bots',c.state->'bots')) AS circle
                FROM circles c WHERE c.invite=$1 FOR UPDATE`,
                [invite],
              )
            )[0]
          : undefined;
        if (!guest && existing) {
          const ids = existing.circle.players.map((p) => p.id);
          const [conflict] = await query(
            tx,
            `SELECT 1 FROM friendships
            WHERE ((low_id=$1 AND high_id=ANY($2::uuid[])) OR (high_id=$1 AND low_id=ANY($2::uuid[])))
              AND status IN ('blocked','mutual') UNION ALL SELECT 1 FROM safety_removals WHERE player=$1 AND circle=$3 LIMIT 1`,
            [player.id, ids, existing.id],
          );
          if (conflict) return missing();
        }
        const now = clock();
        const members = existing?.circle.players.map((p) => p.id) ?? [];
        if (!guest) members.push(player.id);
        const grants =
          members.length && !player.practice && !existing?.circle.bots
            ? await query<{ product: string }>(tx, activeProductsSql('list'), [
                members,
                productIds,
                now,
              ])
            : [];
        const eligible = accessiblePacks(grants.map((g) => g.product)).map((pack) => pack.id);
        let row: GroupRoster;
        if (invite) {
          if (!existing) return missing();
          row = existing;
          const addition = prepareAdmission(row, { ...entry, invite }, player, now, eligible);
          const values = [row.id, addition.player, addition.seat];
          if (guest && !friends) {
            await query(tx, `WITH game AS (${appendMember}), ${guestWrites}`, [
              ...values,
              player.id,
              player.name,
              player.practice,
              session,
            ]);
            return info(row, player.id, now);
          }
          await query(tx, appendMember, values);
        } else {
          const created = admit(newGroup(entry, now), entry, player, now, eligible);
          await query(
            tx,
            'INSERT INTO circles(id,title,state,invite,expires) VALUES ($1,$2,$3,$4,$5)',
            [created.id, created.title, created.circle, created.invite, created.expires],
          );
          row = created;
        }
        if (friends) {
          const offers = await query(
            tx,
            `UPDATE friendships SET
            to_low=CASE WHEN high_id=$1 THEN $3 ELSE to_low END,
            to_high=CASE WHEN low_id=$1 THEN $3 ELSE to_high END
            WHERE status='friends' AND ((low_id=$1 AND high_id=ANY($2::uuid[]))
              OR (high_id=$1 AND low_id=ANY($2::uuid[]))) RETURNING 1`,
            [player.id, friends, row.invite],
          );
          if (offers.length !== friends.length) return missing();
        }
        if (invite && !guest) {
          const consumed = await query(
            tx,
            `UPDATE friendships SET
            to_low=CASE WHEN low_id=$1 THEN NULL ELSE to_low END,
            to_high=CASE WHEN high_id=$1 THEN NULL ELSE to_high END
            WHERE (low_id=$1 AND to_low=$2) OR (high_id=$1 AND to_high=$2) RETURNING 1`,
            [player.id, invite],
          );
          if (offer && !consumed.length) return missing();
        }
        if (guest) {
          await query(tx, 'INSERT INTO players(id,name,practice) VALUES ($1,$2,$3)', [
            player.id,
            player.name,
            player.practice,
          ]);
          await query(tx, 'INSERT INTO sessions(digest,player,home) VALUES ($1,$2,$3)', [
            session,
            player.id,
            row.id,
          ]);
        } else
          await query(tx, 'UPDATE sessions SET home=$2 WHERE player=$1 AND home IS NULL', [
            player.id,
            row.id,
          ]);
        await query(tx, 'INSERT INTO memberships(player,circle) VALUES ($1,$2)', [
          player.id,
          row.id,
        ]);
        return info(row, player.id, now);
      });
    },
    async get(digest, edit, id, dealAt) {
      if (!edit) return lookup(pool, digest, id);
      return transaction(async (tx) => {
        const { products, ...row } = await lookup(tx, digest, id, true, dealAt);
        const { facts, observations, verdict } = edit(
          row,
          accessiblePacks(products ?? []).map((pack) => pack.id),
        );
        const batch = record ? observations : [...facts, ...observations];
        if (batch.length || verdict) {
          await query(
            tx,
            'UPDATE circles SET state=$2 WHERE id=$1 RETURNING activity_append($3::jsonb), highlight_append(id,$4::jsonb)',
            [row.id, row.circle, activityBatch(batch), verdict],
          );
        } else await query(tx, 'UPDATE circles SET state=$2 WHERE id=$1', [row.id, row.circle]);
        if (facts.length) await record?.(tx, facts);
        return row;
      });
    },
    async home(digest, page, clock) {
      const day = new Date(clock()).toISOString().slice(0, 10);
      // Keep the method lookup on the session side of the paginated membership join.
      const rows = await query<
        Group &
          Pick<Actor, 'name' | 'practice' | 'avatar'> &
          Pick<HomeFeed['profile'], 'companion' | 'frame'> &
          SignIns & {
            player: string;
            link_until: number | null;
            balance: number;
            claimed: boolean;
            recap: boolean;
            pieces: string[];
          }
      >(
        pool,
        `
        SELECT p.id AS player,p.name,p.practice,p.avatar,links.*,s.verified_until::float8 AS link_until,w.avatar AS companion,w.card_back AS frame,${fields},${looks},
          coalesce(w.balance,0) AS balance
        FROM sessions s JOIN players p ON p.id=s.player
        CROSS JOIN LATERAL (SELECT ${signIns},
          EXISTS(SELECT FROM progression_profiles r WHERE r.player_id=p.id::text AND
            (r.totals->>'xp')::bigint>coalesce((r.seen->>'xp')::bigint,0)) AS recap,
          EXISTS(SELECT FROM shop_ledger WHERE player_id=p.id AND kind='award' AND source_id=$4) AS claimed,
          ARRAY(SELECT source_id FROM shop_ledger WHERE player_id=p.id AND kind='purchase' AND source_id IN ('owl','avatar-sprout','sunny','avatar-miso')) AS pieces OFFSET 0) links
        LEFT JOIN shop_wallet w ON w.player_id=p.id
        LEFT JOIN LATERAL (
          SELECT circle FROM memberships WHERE player=s.player AND circle > $2
          ORDER BY circle LIMIT $3
        ) m ON true LEFT JOIN circles c ON c.id=m.circle
        WHERE s.digest=$1 ORDER BY m.circle`,
        [digest, page.cursor ?? zero, page.limit + 1, giftSource(day)],
      );
      const player = human(rows[0]);
      const home = feed(
        {
          id: player.player,
          name: player.name,
          avatar: player.avatar,
          companion: player.companion,
          frame: player.frame,
          ...methods(player),
          linkUntil: player.link_until ?? undefined,
        },
        rows.filter((r) => r.id),
        page.limit,
        clock(),
      );
      if (player.recap) home.rewardsReady = true;
      home.wallet = {
        balance: player.balance,
        giftDay: player.claimed ? undefined : day,
        burstDay: player.claimed ? day : undefined,
        pieces: player.pieces,
      };
      if (!player.practice)
        home.supportRef = createHash('sha256')
          .update('support:' + player.player)
          .digest('hex')
          .slice(0, 16);
      return home;
    },
    async group(digest, id, action, clock) {
      if (action === 'read') {
        const row = await lookupRoster(pool, digest, id, false);
        return info(row, row.player, clock());
      }
      return transaction(async (tx) => {
        if (action !== 'leave') {
          const row = await lookupRoster(tx, digest, id, true);
          const now = clock();
          changeSettings(row, action, now);
          if (action === 'rotate' || action === 'revoke')
            await query(tx, 'UPDATE circles SET invite=$2,expires=$3 WHERE id=$1', [
              id,
              row.invite,
              row.expires,
            ]);
          else
            await query(
              tx,
              "UPDATE circles SET state=jsonb_set(state,'{players}',$2::jsonb) WHERE id=$1",
              [id, JSON.stringify(row.circle.players)],
            );
          return info(row, row.player, now);
        }
        await actor(tx, digest, true);
        const row = await lookup(tx, digest, id, true);
        const now = clock();
        changeGroup(row, action, now);
        if (row.circle.players.length)
          await query(tx, 'SELECT highlight_leave($1,$2)', [id, row.player]);
        else await query(tx, 'DELETE FROM highlights WHERE circle_id=$1', [id]);
        await query(tx, 'DELETE FROM memberships WHERE player=$1 AND circle=$2', [row.player, id]);
        await query(
          tx,
          `UPDATE sessions SET home=(SELECT circle FROM memberships WHERE player=$1 ORDER BY circle LIMIT 1)
          WHERE player=$1 AND home=$2`,
          [row.player, id],
        );
        if (row.circle.players.length === 0)
          await query(tx, 'DELETE FROM circles WHERE id=$1', [id]);
        else
          await query(tx, 'UPDATE circles SET state=$2,invite=$3,expires=$4 WHERE id=$1', [
            id,
            row.circle,
            row.invite,
            row.expires,
          ]);
        return info(row, row.player, now);
      });
    },
    async profile(digest, patch) {
      if (patch) {
        const [updated] = await query<PrivateProfile>(
          pool,
          `
          UPDATE players p SET name=coalesce($2,p.name),requests=coalesce($3,p.requests),
          avatar=coalesce($4,p.avatar),
          friend_hash=CASE WHEN $3=false THEN NULL ELSE p.friend_hash END,
          friend_until=CASE WHEN $3=false THEN NULL ELSE p.friend_until END
          FROM sessions s WHERE s.digest=$1 AND s.player=p.id AND NOT p.practice
          RETURNING p.id,p.name,p.requests,p.avatar,p.practice,${signIns}`,
          [digest, patch.name, patch.requests, patch.avatar],
        );
        if (updated) {
          const { id, name, requests, avatar } = updated;
          return { id, name, requests, ...(avatar && { avatar }), ...methods(updated) };
        }
      }
      const [row] = await query<PrivateProfile>(
        pool,
        `SELECT p.id,p.name,p.requests,p.practice,p.avatar,${signIns}
        FROM sessions s JOIN players p ON p.id=s.player WHERE s.digest=$1`,
        [digest],
      );
      const { id, name, requests, avatar } = human(row);
      return { id, name, requests, ...(avatar && { avatar }), ...methods(row) };
    },
    async friendCode(digest, code) {
      const [row] = await query(
        pool,
        `UPDATE players p SET friend_hash=$2, friend_until=$3
        FROM sessions s WHERE s.digest=$1 AND p.id=s.player AND NOT p.practice AND ($2::text IS NULL OR p.requests)
        RETURNING 1`,
        [digest, code?.hash, code?.expiresAt],
      );
      if (!row) {
        await actor(pool, digest);
        return missing();
      }
    },
    async friends(digest, page, now) {
      const { id } = await actor(pool, digest);
      const rows = await query<
        Relation & { id: string; name: string; invitation?: Contact['invitation'] }
      >(
        pool,
        `
        SELECT f.actor,f.status,p.id,p.name,
          CASE WHEN c.id IS NOT NULL THEN json_build_object('circleId',c.id,'title',c.title) END AS invitation FROM (
          (SELECT actor,status,high_id AS peer,to_low AS offer FROM friendships WHERE low_id=$1 AND high_id>$2
            AND anonymous_block IS DISTINCT FROM $1 AND (status <> 'blocked' OR actor=$1) ORDER BY high_id LIMIT $3)
          UNION ALL
          (SELECT actor,status,low_id AS peer,to_high AS offer FROM friendships WHERE high_id=$1 AND low_id>$2
            AND anonymous_block IS DISTINCT FROM $1 AND (status <> 'blocked' OR actor=$1) ORDER BY low_id LIMIT $3)
        ) f JOIN players p ON p.id=f.peer LEFT JOIN circles c ON c.invite=f.offer AND c.expires>$4 ORDER BY p.id LIMIT $3`,
        [id, page.cursor ?? zero, page.limit + 1, now],
      );
      return contacts(id, rows, page);
    },
    async throttle(digest, category, now) {
      const [result] = await query<{ practice: boolean; allowed: boolean }>(
        pool,
        `WITH actor AS (
          SELECT p.id,p.practice FROM sessions s JOIN players p ON p.id=s.player
          WHERE s.digest=$1 FOR KEY SHARE OF p
        ), counted AS (
          INSERT INTO safety_limits AS l(player,category,bucket,attempts)
          SELECT id,$2,$3,1 FROM actor WHERE NOT practice
          ON CONFLICT(player,category) DO UPDATE SET bucket=$3,
            attempts=CASE WHEN l.bucket=$3 THEN l.attempts+1 ELSE 1 END
          WHERE l.bucket<>$3 OR l.attempts<$4 RETURNING 1
        ) SELECT practice,EXISTS(SELECT FROM counted) AS allowed FROM actor`,
        [digest, category, bucket(now), quotas[category]],
      );
      if (!human(result).allowed) limited();
    },
    friend(digest, edit, clock) {
      return transaction((tx) => relationship(tx, digest, edit, clock));
    },
    safety(digest, command, clock) {
      return transaction(async (tx) => {
        if (!('circleId' in command)) return relationship(tx, digest, command, clock);
        if (command.action === 'block' || command.action === 'remove') {
          const row = await lookup(tx, digest, command.circleId);
          const subject = memberTarget(row, command).id;
          return relationship(
            tx,
            digest,
            { action: command.action, playerId: subject },
            clock,
            command,
          );
        }
        const row = await lookup(tx, digest, command.circleId, true);
        await recheck(tx, digest, row.player);
        await fileReport(tx, groupCase(row, command, clock()));
      });
    },
    deleteProfile(digest, practice, clock) {
      return transaction((tx) => deleteProfile(tx, digest, practice, clock));
    },
    async recovery(digest, hash) {
      const [row] = await query(
        pool,
        `UPDATE sessions s SET recovery=$2 FROM players p
        WHERE s.digest=$1 AND p.id=s.player AND NOT p.practice AND NOT EXISTS (SELECT FROM identities WHERE player=p.id) RETURNING p.id`,
        [digest, hash],
      );
      if (!row) {
        await actor(pool, digest);
        throw new SocialError(403, 'Use your linked sign-in to recover this profile.');
      }
    },
    async recover(hash, digest) {
      const [row] = await query(
        pool,
        `
        UPDATE sessions SET digest=$2, recovery=NULL
        WHERE recovery=$1 AND NOT EXISTS (SELECT FROM identities WHERE player=sessions.player) RETURNING player`,
        [hash, digest],
      );
      authenticated(row);
    },
  };
}
const zero = '00000000-0000-0000-0000-000000000000';
