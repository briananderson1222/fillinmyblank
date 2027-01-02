import type { ActivityFeed, ActivityItem, NotificationPreferences } from '@fimb/contracts';
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { enablePush, forgetPush, supportsPush } from './push';
import { Crown } from '../crown';
import { demoToken } from '../review';
import { Button } from '../home/play';
import { InlineAction } from '../social/InlineAction';
import { gold, ink, mint, paper } from '../card-motion';

const labels: Record<ActivityItem['kind'], string> = {
  verdict: 'A winner was crowned',
  answered: 'You sent a card',
  judged: 'You picked a winner',
  won: 'Your card won! Try to stay humble.',
  reaction_received: 'Someone reacted to your card',
  daily_completed: 'You entered the Daily Blank',
  turn_ready: 'It’s your turn',
};

type Props = {
  playerId: string;
  token: string;
  request: <T>(path: string, token: string, payload?: unknown) => Promise<T>;
  onOpen: (circleId: string) => void;
};

function hourLabel(hour: number) {
  return `${String(hour).padStart(2, '0')}:00`;
}

function Hour({
  label,
  hour,
  change,
}: {
  label: string;
  hour: number;
  change: (hour: number) => void;
}) {
  return (
    <View style={s.row}>
      <Text style={s.label}>
        {label} {hourLabel(hour)}
      </Text>
      <View style={s.row}>
        {[-1, 1].map((delta) => (
          <Pressable
            key={delta}
            accessibilityRole="button"
            accessibilityLabel={label + (delta < 0 ? ' one hour earlier' : ' one hour later')}
            style={s.button}
            onPress={() => change((hour + delta + 24) % 24)}
          >
            <Text style={s.label}>{delta < 0 ? '−' : '+'}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function alertsOn(p: NotificationPreferences) {
  return p.turns || p.verdicts || p.reminders || p.digest;
}

// A crowned envelope. The heading and message carry the meaning without art.
function Envelope() {
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={s.art}
    >
      <Crown width={44} />
      <View style={s.envelope}>
        <View style={s.flap} />
        <View style={s.seal} />
      </View>
    </View>
  );
}

export function ActivityScreen(props: Props) {
  return <Panel key={props.playerId} {...props} />;
}

function Panel({ token, request, onOpen }: Props) {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [reload, setReload] = useState(0);
  const [settings, setSettings] = useState(false);
  const [feed, setFeed] = useState<ActivityFeed>();
  const [draft, setDraft] = useState<NotificationPreferences>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(true);
  const zone = demoToken(token) ? 'UTC' : Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  useEffect(() => {
    let active = true;
    setBusy(true);
    setStatus(reload ? 'Refreshing activity…' : 'Loading activity…');
    request<ActivityFeed>('activity', token)
      .then((data) => {
        if (!active) return;
        setFeed(demoToken(token) ? { ...data, push: undefined } : data);
        setDraft(
          data.preferences.revision ? data.preferences : { ...data.preferences, timeZone: zone },
        );
        setStatus('');
      })
      .catch(() => {
        if (!active) return;
        setFeed(undefined);
        setDraft(undefined);
        setStatus('Couldn’t load your activity. Hit refresh to try again.');
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [reload, token, request, zone]);

  useEffect(() => {
    if (settings || busy) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setReload((n) => n + 1);
    });
    return () => sub.remove();
  }, [settings, busy]);

  const offer = feed?.push && supportsPush(feed.push) ? feed.push : undefined;
  const canEnable =
    !!draft?.revision && alertsOn(draft) && !draft.muted && draft === feed?.preferences;
  const enrolling = useRef(false);
  async function register(preferences = draft) {
    if (
      !preferences ||
      !offer ||
      !preferences.revision ||
      preferences.muted ||
      !alertsOn(preferences) ||
      !mounted.current ||
      enrolling.current
    )
      return;
    enrolling.current = true;
    setBusy(true);
    setStatus('Checking notification permission…');
    try {
      const ok = await enablePush(offer, token, preferences.revision, () => mounted.current);
      if (!mounted.current) return;
      if (ok) {
        setFeed((f) => f && { ...f, push: { ...offer, registered: true } });
        setStatus('Alerts are on for this device (good for 28 days).');
      } else
        setStatus(
          'Preferences saved. Check your phone’s notification permission, then enable alerts here.',
        );
    } catch {
      setStatus('Preferences saved. Couldn’t enable alerts. Refresh and try again.');
    } finally {
      enrolling.current = false;
      setBusy(false);
    }
  }
  const saving = useRef(false);
  async function save(unsubscribe = false, enable = false) {
    if (!draft || busy || saving.current) return;
    saving.current = true;
    setBusy(true);
    setStatus('Saving…');
    try {
      const saved = await request<NotificationPreferences>(
        unsubscribe ? 'activity/unsubscribe' : 'activity/preferences',
        token,
        unsubscribe ? {} : draft,
      );
      if (!mounted.current) return;
      const off = !alertsOn(saved);
      if (off && !demoToken(token)) await forgetPush().catch(() => {});
      setFeed(
        (f) =>
          f && {
            ...f,
            preferences: saved,
            recap:
              saved.digest && !saved.muted && saved.timeZone === f.preferences.timeZone
                ? f.recap
                : undefined,
            push: off && f.push ? { ...f.push, registered: false } : f.push,
          },
      );
      setDraft(saved);
      if (enable && !offer?.registered) await register(saved);
      else setStatus(unsubscribe ? 'All notifications turned off.' : 'Settings saved.');
    } catch {
      setStatus('Couldn’t save your changes. Refresh to check your settings.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  function edit(changes: Partial<NotificationPreferences>) {
    if (!draft || busy) return;
    setDraft({ ...draft, ...changes });
    setStatus('');
  }

  return (
    <View style={[s.screen, s.content]}>
      <View style={[s.row, s.hero]}>
        <View style={s.row}>
          <Envelope />
          <Text accessibilityRole="header" style={s.title}>
            Activity
          </Text>
        </View>
        <InlineAction
          icon="arrow.clockwise"
          title="Refresh"
          disabled={busy}
          act={() => setReload((n) => n + 1)}
        />
      </View>
      {!!status && (
        <Text accessibilityLiveRegion="polite" style={s.body}>
          {status}
        </Text>
      )}
      {!settings && draft && offer && (
        <View style={[s.panel, s.ready]}>
          <Text style={s.label}>
            {draft.muted
              ? 'Alerts muted'
              : offer.registered
                ? 'Alerts active on one device'
                : 'Catch your next turn'}
          </Text>
          <Text style={s.body}>
            {offer.registered && !draft.muted
              ? [
                  draft.turns && 'Turns',
                  draft.verdicts && 'Results',
                  draft.reminders && 'Reminders',
                  draft.digest && 'Daily recap',
                ]
                  .filter(Boolean)
                  .join(' · ')
              : 'Choose when to hear about new cards and results. Names and cards stay private.'}
          </Text>
          {!offer.registered && canEnable && (
            <Button title="Enable saved alerts here" act={() => void register()} disabled={busy} />
          )}
        </View>
      )}
      {draft && (
        <InlineAction
          disabled={busy}
          icon={settings ? 'chevron.backward' : 'bell'}
          title={settings ? 'Back to activity' : 'Notification settings'}
          act={() => setSettings(!settings)}
        />
      )}
      {draft && settings && (
        <View style={s.panel}>
          <Text accessibilityRole="header" style={s.title}>
            Notifications
          </Text>
          <Text style={s.body}>
            {offer
              ? 'Choose alerts for 28 days. Up to 4 per day, with no names or cards. You can also save without enabling this device.'
              : feed?.push
                ? 'Save your choices here. Enable alerts in a supported version of the mobile app.'
                : 'Choose what appears in Activity. Push alerts aren’t available here yet.'}
          </Text>
          {(
            [
              ['turns', 'New blanks to answer or judge'],
              ['verdicts', 'Results for rounds I played'],
              ['reminders', 'Nudge me after 2 hours'],
              ['digest', '9 AM daily recap (wins, reactions & Daily Blank)'],
              ['muted', 'Mute all notifications'],
            ] as const
          ).map(([key, label]) => (
            <Pressable
              key={key}
              accessibilityRole="switch"
              aria-checked={draft[key]}
              accessibilityState={{ checked: draft[key], disabled: busy }}
              accessibilityLabel={label}
              disabled={busy}
              onPress={() => edit({ [key]: !draft[key] })}
              style={[s.row, s.toggle]}
            >
              <Text style={[s.label, s.grow]}>{label}</Text>
              <Text style={[s.label, s.badge, draft[key] && s.on]}>
                {draft[key] ? 'On' : 'Off'}
              </Text>
            </Pressable>
          ))}
          <Text style={s.label}>Quiet hours · {draft.timeZone}</Text>
          {draft.timeZone !== zone && (
            <InlineAction
              title={`Use ${zone}`}
              act={() => edit({ timeZone: zone })}
              disabled={busy}
            />
          )}
          <Hour
            label="From"
            hour={draft.quietStart}
            change={(quietStart) => edit({ quietStart })}
          />
          <Hour label="Until" hour={draft.quietEnd} change={(quietEnd) => edit({ quietEnd })} />
          <Text style={s.body}>
            {draft.quietStart === draft.quietEnd
              ? 'Quiet hours are off.'
              : `Alerts pause until ${hourLabel(draft.quietEnd)}. Match both times to turn quiet hours off.`}
          </Text>
          {offer && !offer.registered && !draft.muted && alertsOn(draft) && !canEnable && (
            <Button
              disabled={busy}
              color={gold}
              title="Save & enable on this device"
              act={() => save(false, true)}
            />
          )}
          <Button disabled={busy} title="Save settings" act={() => save()} />
          {feed?.push?.registered && (
            <Text style={s.body}>
              Alerts are active on one device.{' '}
              {offer
                ? 'Renewing here replaces that device.'
                : 'Tap Unsubscribe below to turn them off.'}
            </Text>
          )}
          {offer && (
            <>
              <Text style={s.body}>
                Turns can pop up and play a sound. Recaps stay quiet. Your phone controls sounds and
                banners.
              </Text>
              <InlineAction
                title="Phone settings"
                act={() =>
                  void Linking.openSettings().catch(() =>
                    setStatus('Open notification settings on your phone.'),
                  )
                }
              />
              {!canEnable && (offer.registered || draft.muted || !alertsOn(draft)) && (
                <Text style={s.body}>
                  Turn on at least one alert (with Mute off) and hit Save before enabling this
                  device.
                </Text>
              )}
              <InlineAction
                icon="bell.badge"
                title={offer.registered ? 'Renew on this device' : 'Enable on this device'}
                disabled={busy || !canEnable}
                act={() => void register()}
              />
            </>
          )}
          <InlineAction
            tone="danger"
            title="Unsubscribe from all"
            disabled={busy}
            act={() => save(true)}
          />
        </View>
      )}
      {feed && !settings && (
        <>
          {feed.recap && (
            <View style={[s.panel, s.ready]}>
              <Text accessibilityRole="header" style={s.title}>
                Yesterday’s recap
              </Text>
              <Text style={s.body}>Wins · {feed.recap.wins}</Text>
              <Text style={s.body}>Reactions · {feed.recap.reactions}</Text>
              <Text style={s.body}>Daily Blank · {feed.recap.challenges}</Text>
            </View>
          )}
          <Text accessibilityRole="header" style={s.title}>
            Last two weeks
          </Text>
          {!feed.items.length && (
            <Text style={s.body}>
              Quiet enough to hear a card drop. Your turns and wins will appear here.
            </Text>
          )}
          {feed.items.map(({ kind, circleId, occurredAt }, i) => {
            const content = (
              <>
                <View style={s.row}>
                  {kind === 'won' && <Crown width={36} />}
                  <Text style={[s.label, s.grow]}>{labels[kind]}</Text>
                </View>
                <View style={s.row}>
                  <Text style={s.date}>{new Date(occurredAt).toLocaleString()}</Text>
                  {circleId && <Text style={s.open}>Open game →</Text>}
                </View>
              </>
            );
            const key = `${kind}-${occurredAt}-${i}`;
            return circleId ? (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityHint="Open this game"
                style={({ pressed }) => [
                  s.entry,
                  kind === 'won' && s.win,
                  kind === 'turn_ready' && s.ready,
                  pressed && s.pressed,
                ]}
                onPress={() => onOpen(circleId)}
              >
                {content}
              </Pressable>
            ) : (
              <View key={key} style={s.entry}>
                {content}
              </View>
            );
          })}
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  screen: { backgroundColor: paper, borderRadius: 22 },
  hero: {
    backgroundColor: mint,
    borderWidth: 2,
    borderBottomWidth: 5,
    borderColor: ink,
    borderRadius: 16,
    padding: 10,
  },
  art: { alignItems: 'center', transform: [{ rotate: '-9deg' }] },
  envelope: {
    marginTop: -16,
    width: 54,
    height: 34,
    backgroundColor: paper,
    borderColor: ink,
    borderWidth: 2,
    borderRadius: 6,
    overflow: 'hidden',
    alignItems: 'center',
  },
  flap: {
    width: 40,
    height: 40,
    borderWidth: 2,
    borderColor: ink,
    backgroundColor: '#fff',
    marginTop: -25,
    transform: [{ rotate: '45deg' }],
  },
  seal: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: ink,
    backgroundColor: gold,
    marginTop: 0,
  },
  entry: {
    minHeight: 52,
    gap: 5,
    padding: 10,
    borderRadius: 12,
    borderBottomColor: '#d8d6cb',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  date: { fontSize: 14, color: '#405b68', maxWidth: '100%' },
  open: { color: '#104e55', fontSize: 15, fontWeight: '700' },
  win: { backgroundColor: '#fff0b6' },
  ready: { backgroundColor: '#d6fff1' },
  pressed: { opacity: 0.7 },
  content: { padding: 16, gap: 14, width: '100%', maxWidth: 560, alignSelf: 'center' },
  title: { color: ink, fontFamily: 'Slab', fontSize: 22, lineHeight: 32, flexShrink: 1 },
  body: { color: ink, fontSize: 16 },
  label: { color: ink, fontSize: 16, fontWeight: '800' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  grow: { flex: 1 },
  panel: {
    borderColor: ink,
    borderWidth: 2,
    borderRadius: 18,
    borderBottomWidth: 5,
    backgroundColor: '#fffdf7',
    padding: 14,
    gap: 10,
  },
  toggle: { minHeight: 48 },
  badge: { backgroundColor: paper, borderRadius: 12, padding: 8 },
  on: { backgroundColor: mint },
  button: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderColor: ink,
    borderWidth: 2,
    borderBottomWidth: 4,
    backgroundColor: paper,
    borderRadius: 14,
    paddingHorizontal: 10,
  },
});
