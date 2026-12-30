import type { PoolClient } from 'pg';
import { connect } from '../pool.ts';

// No fallback to the application, migration or test database. Keep pg options
// out of the URL except for explicit certificate and hostname verification.
export function operatorPool(env: NodeJS.ProcessEnv) {
  if (env.SAFETY_OPERATIONS !== 'enabled' || !env.SAFETY_DATABASE_URL)
    throw new Error('Private operations disabled');
  const url = new URL(env.SAFETY_DATABASE_URL);
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.username ||
    !url.hostname ||
    url.pathname.length < 2 ||
    url.hash ||
    (url.search !== '?sslmode=verify-full' &&
      !(url.search === '' && ['127.0.0.1', '[::1]'].includes(url.hostname)))
  )
    throw new Error('Invalid operator address');
  return connect(url.href, 1);
}

// PostgreSQL authenticates and checks each statement's actual grants. Refuse
// mixed-purpose credentials even when they could execute the statement.
export async function authorize(tx: PoolClient, command: string) {
  const {
    rows: [access],
  } = await tx.query<{
    now: string;
    retention: boolean;
    upgrade: boolean;
    queue: boolean;
  }>(`SELECT floor(extract(epoch FROM transaction_timestamp()) * 1000)::bigint AS now,
    has_table_privilege('safety_reports','DELETE') AS retention,
    has_column_privilege('friendships','status','SELECT') AS upgrade,
    has_column_privilege('safety_reports','kind','SELECT') AS queue
    FROM pg_catalog.pg_roles WHERE rolname=session_user AND current_user=session_user
      AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls
        OR has_any_column_privilege('safety_reports','INSERT,UPDATE')
        OR has_table_privilege('safety_reports','TRUNCATE')
        OR has_any_column_privilege('safety_reviews','UPDATE')
        OR has_table_privilege('safety_reviews','DELETE,TRUNCATE')
        OR has_column_privilege('safety_reviews','reviewer','INSERT')
        OR has_column_privilege('safety_reviews','id','INSERT')
        OR has_column_privilege('safety_reviews','decided','INSERT')
        OR has_column_privilege('sessions','digest','SELECT')
        OR has_column_privilege('sessions','recovery','SELECT'))`);
  const retention = command === 'prune' || command === 'preview';
  const upgrade = command === 'reconcile';
  if (
    !access ||
    access.retention !== retention ||
    access.upgrade !== upgrade ||
    access.queue !== (!retention && !upgrade)
  )
    throw new Error('Restricted login required');
  return Number(access.now);
}
