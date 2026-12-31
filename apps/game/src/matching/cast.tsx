import { botNames } from '@fimb/contracts/bots';
import { Image, View } from 'react-native';

// The order matches the original drawings in docs/design/bots.svg.
// Only public roster names and confirmed verdicts get a portrait.
export const cast = [
  {
    name: 'Pip',
    taste: 'Animal antics',
    hints: ['Put a raccoon in it.', 'I’ll hear the goose out.', 'Dogs get my vote. Usually.'],
    wins: ['Somebody tell my dog.', 'I owe it all to the squirrels.'],
    cheers: 'You made me snort. Twice.',
  },
  {
    name: 'Dot',
    taste: 'Food disasters',
    hints: ['Can I get fries with that?', 'Make it extra cheesy.', 'I came for the snacks.'],
    wins: ['I’d like to thank butter.', 'Save me a slice of that crown.'],
    cheers: 'I just spit out my soup.',
  },
  {
    name: 'Kit',
    taste: 'Space oddities',
    hints: ['Take me somewhere weird.', 'Aliens get dibs.', 'Is it legal on the moon?'],
    wins: ['One small step for Kit.', 'I can see my house from here!'],
    cheers: 'You cracked my visor.',
  },
  {
    name: 'Ace',
    taste: 'Sports chaos',
    hints: ['Swing for the fences.', 'Give me a photo finish.', 'I live for a good foul.'],
    wins: ['I practiced in the mirror.', 'Put that on the jumbotron.'],
    cheers: 'Fine. I’ll retire.',
  },
  {
    name: 'Bea',
    taste: 'School drama',
    hints: [
      'Give me detention material.',
      'Make the librarian laugh.',
      'Show your work. Or don’t.',
    ],
    wins: ['I did the extra credit.', 'That’s going in the yearbook.'],
    cheers: 'A plus. See me after class.',
  },
  {
    name: 'Max',
    taste: 'Royal nonsense',
    hints: ['Bring me a dragon.', 'Enchant me.', 'The kingdom needs a laugh.'],
    wins: ['Finally, a hat that fits.', 'I hereby declare a holiday.'],
    cheers: 'You may keep the dragon.',
  },
  {
    name: 'Lou',
    taste: 'Showbiz mayhem',
    hints: ['Give me a showstopper.', 'I need a new band name.', 'Make it loud.'],
    wins: ['Mom, I’m on the big screen!', 'You’ve been a lovely crowd.'],
    cheers: 'I’m stealing that for my tour.',
  },
] as const satisfies readonly {
  name: (typeof botNames)[number];
  taste: string;
  hints: readonly string[];
  wins: readonly string[];
  cheers: string;
}[];

export type Bot = (typeof cast)[number];

export function botFor(label: string) {
  return cast.find((bot) => label === `${bot.name} · BOT`);
}

// Keep a line stable through previews, refreshes and replays of the same round.
export function lineFor(lines: readonly string[], seat: string) {
  return lines[(seat.charCodeAt(0) || 0) % lines.length];
}

export function BotFace({ bot, size }: { bot: Bot; size: number }) {
  return (
    <View aria-hidden style={{ width: size, height: size, overflow: 'hidden' }}>
      <Image
        aria-hidden
        accessibilityIgnoresInvertColors
        source={require('../../assets/bots.png')}
        style={{
          position: 'absolute',
          width: size * botNames.length,
          height: size,
          left: -size * botNames.indexOf(bot.name),
        }}
      />
    </View>
  );
}

export function Lineup({ bots, size }: { bots: readonly Bot[]; size: number }) {
  return (
    <View
      aria-hidden
      style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center' }}
    >
      {bots.map((bot, i) => (
        <View key={bot.name} style={{ marginLeft: i ? -Math.round(size * 0.2) : 0 }}>
          <BotFace bot={bot} size={size} />
        </View>
      ))}
    </View>
  );
}

export function BotRoster({ names }: { names: string[] }) {
  const bots = names.map(botFor).filter((bot) => bot !== undefined);
  return bots.length ? <Lineup bots={bots} size={40} /> : null;
}
